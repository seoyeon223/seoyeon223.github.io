---
layout: page
title: LatticeBench
permalink: /en/projects/latticebench/
alt_url: /projects/latticebench/
---

A research project measuring what it costs to compute SWIFFT, a lattice-based hash, inside a zero-knowledge proof (STARK). I built a SWIFFT circuit on Plonky3 and compared it with Keccak-256, Poseidon2 and SHA-256.

- GitHub: [seoyeon223/LatticeBench](https://github.com/seoyeon223/LatticeBench)

| Period | May 2026 – Sep 2026 (re-measured Dec 2026) |
| Type | Personal research project, open source (MIT / Apache-2.0) |
| Stack | Rust, Plonky3 (`64b3cc0`), AVX2, Python (Streamlit) |
| Measurement tools | Criterion, dhat, pprof |

**Summary**

- For a 1 KB input, the SWIFFT trace is 2.3× the size of Keccak's and 165× that of Poseidon2. With all three circuits on the same proof settings, SWIFFT takes 5.9× the proving time and 4.3× the peak memory of Keccak.
- 38.5% of the cells are bit decompositions, needed to check arithmetic mod 257 inside the BabyBear field. Another 30.5% is padding to a power-of-two row count.
- The circuit checks the calculation in each row but **not the connections between rows**. It therefore does not prove a whole hash, and the SWIFFT costs here should be read as lower than those of a finished circuit.

Contents

* TOC
{:toc}

---

## Question

SWIFFT is a hash defined as a sum of polynomial products. The difficulty of finding collisions can be tied to lattice problems, and the work is mostly additions and multiplications. That looks like a better fit for proof circuits than Keccak or SHA-256, which are full of bit operations.

However, SWIFFT computes modulo 257, while the STARK computes over a different prime, BabyBear (2³¹ − 2²⁷ + 1). I wanted to find out what SWIFFT costs with that difference included, and where the cost comes from.

| Measurement | Meaning | Method |
|---|---|---|
| Native speed | Time to hash on an ordinary CPU | Criterion |
| Trace size | Number of cells in the table recording the computation to prove | rows × columns |
| Proving memory | Peak heap from trace generation through proving | dhat |
| Proving time | Time to produce the proof | wall clock |

## What is compared

| Hash | Native implementation | Proof circuit |
|---|---|---|
| SWIFFT | Three of my own (Naive, Scalar, AVX2) | My own, 48 columns |
| Keccak-256 | `p3-keccak` | Official Plonky3 circuit, 2,633 columns |
| Poseidon2 | `p3-baby-bear` (width 16) | Official Plonky3 circuit, 298 columns |
| SHA-256 | `p3-sha256` | Synthetic circuit with bit decomposition and XOR only, 97 columns |

The SHA-256 circuit has no modular addition, rotations, Ch/Maj or message schedule. It does not represent the proving cost of real SHA-256, so it is left out of the circuit comparisons below.

## How it was developed

Instead of building the full circuit at once, I first wrote a simple implementation to serve as the reference and compared each later step against it.

```
1. Direct implementation   O(N²) polynomial multiplication (Naive)
2. Fast implementations    NTT → AVX2, checked against step 1
3. One circuit per gate    UNPACK, MULMOD, BFLY: prove, verify, try forgeries
4. Unified circuit         three gates in one table, chosen by selectors
5. Full trace              1 KB input; output computation checked against step 1
6. Measurement             speed, cells, memory, cost breakdown per gate
```

### 1) SWIFFT implementations

The parameters are q = 257, N = 64, m = 16. A 256-byte block is cut into 2-bit pieces to form 16 polynomials; each is multiplied by a key polynomial and the products are added. Multiplication follows the rule X⁶⁴ = −1.

| Implementation | Approach |
|---|---|
| Naive | O(N²) multiplication straight from the definition; the reference for the others |
| Scalar | O(N log N) with a Stockham NTT; key NTTs are precomputed |
| AVX2 | First 3 of 6 NTT stages scalar; last 3 stages and pointwise products 8 at a time. Falls back to scalar without AVX2 |

- **Reduction without division**: since 256 ≡ −1 (mod 257), subtract the high bits from the low 8 bits and add 257 if the result is negative.
- **Only one inverse transform**: the NTT is linear, so all 16 products are added in NTT form and converted back once.
- **Why the first 3 stages are scalar**: each group has fewer than 8 butterflies, so shuffling lanes would cost more than it saves.

Some bugs were fixed along the way. Scalar returned the value from before the final untwist step, and an early AVX2 version was missing stages, so its forward and inverse transforms did not match. Tests now compare the results with values computed from the definition.

### 2) Proof circuit

Each row is one gate. Exactly one of three selectors is 1, which decides the gate type.

| Gate | Job | Main constraints |
|---|---|---|
| UNPACK | Split a byte into four 2-bit coefficients | Every bit is 0 or 1; recombining gives the byte |
| MULMOD | u · f mod 257 | `prod = 257k + r`, r in 0–256 |
| BFLY | NTT butterfly | Product, remainder, and ranges of the sum and difference |

The constraint that r lies in 0–256 matters: without it, a false answer with `k` lowered by 1 and `r` raised by 257 would also pass. Because 256 does not fit in 8 bits, r is split into its low 8 bits and a top bit, and their product must be 0.

### 3) Cost breakdown

While generating the trace, the program counts rows by gate and purpose. Columns are split into "values the arithmetic needs" and "bit decomposition" to show where the cost comes from.

## Verification

| Target | Contents | Result |
|---|---|---|
| Unit tests | 15, including NTT vs. definition (1,000 random cases), hash vs. definition (200), AVX2 vs. scalar (100) | All pass |
| Single-gate circuits | Honest trace accepted, forged trace rejected | Correct for all 3 |
| Unified circuit | 5 selector and value forgeries | All rejected |
| Full trace | Output for a 256-byte test input compared with Naive | Match |

The circuit tests check that each row is correct. They did not check the connections between rows, which the review found to be a problem. The unit tests now include one that reproduces it; see [below](#problems-found-in-review).

## Results

I re-ran everything while writing this report. Cell counts and peak memory matched the values stored in the repository to the kilobyte. No native speeds had been stored, so those are new measurements.

Environment: Intel Core i7-1360P, Docker (Linux) container, rustc 1.100.1.

### Native speed

![Bar chart of time per 1 KB: SWIFFT-Naive 62.97 µs, Poseidon2 27.86 µs, SWIFFT-Scalar 16.30 µs, SWIFFT-AVX2 7.49 µs, Keccak-256 2.88 µs, SHA-256 0.60 µs]({{ '/assets/img/latticebench-latency-en.svg' | relative_url }})

| Hash | Time per 1 KB | Throughput |
|---|---|---|
| SWIFFT-Naive | 62.97 µs | 15.5 MiB/s |
| SWIFFT-Scalar | 16.30 µs | 59.9 MiB/s |
| SWIFFT-AVX2 | 7.49 µs | 130.3 MiB/s |
| Keccak-256 | 2.88 µs | 339.3 MiB/s |
| Poseidon2 | 27.86 µs | 35.1 MiB/s |
| SHA-256 | 0.60 µs | 1,641 MiB/s |

The NTT gives a 3.9× speedup and AVX2 another 2.2×, for 8.4× over Naive. That is still 2.6× slower than Keccak.

### Trace size (1 KB)

| Circuit | Rows × columns | Cells | Cells per byte | vs. Poseidon2 |
|---|---|---|---|---|
| SWIFFT (4 blocks) | 32,768 × 48 | 1,572,864 | 1,536 | 165× |
| Keccak (8 permutations) | 256 × 2,633 | 674,048 | 658 | 71× |
| Poseidon2 (32 permutations) | 32 × 298 | 9,536 | 9.3 | 1× |

### Proving cost (1 KB, same settings)

The original measurements used different input sizes and settings per circuit, so they could not be compared directly. I measured again with settings under which all three circuits verify (`log_blowup=3`, 100 queries, `cap_height=0`). Times are medians of 10 proofs and do not include trace generation.

| Circuit | Proving time | Verification time | Peak memory |
|---|---|---|---|
| SWIFFT | 1,057 ms | 7.8 ms | 108,494 KB |
| Keccak | 178 ms | 11.8 ms | 25,289 KB |
| Poseidon2 | 3.4 ms | 2.6 ms | 708 KB |

Over four runs of the measurement program, proving time ranged over 1,026–1,136 ms for SWIFFT, 172–228 ms for Keccak and 3.3–5.1 ms for Poseidon2. The slowest values came from a run right after a build.

SWIFFT and Keccak also verify at the lighter `log_blowup=1`, where peak memory is 27,628 KB and 9,395 KB, a 2.9× difference.

### Where the SWIFFT cells go

![Bar chart of SWIFFT cells: bit decomposition 38.5%, row padding 30.5%, unused columns 14.8%, values the arithmetic needs 11.9%, selectors 4.3%]({{ '/assets/img/latticebench-cells-en.svg' | relative_url }})

| Gate | Rows | Share (without padding) |
|---|---|---|
| BFLY | 13,056 | 57.3% |
| MULMOD | 8,704 | 38.2% |
| UNPACK | 1,024 | 4.5% |
| Total | 22,784 (32,768 after padding) | 100% |

Only 11.9% of the cells hold values the arithmetic itself needs. The largest cost is the bit decomposition that shows results are below 257.

## Interpretation

- **Being mostly arithmetic did not make SWIFFT cheap to prove.** When the hash modulus differs from the proof system's field, every reduction needs a range proof. Poseidon2 computes directly in BabyBear and avoids this cost.
- **Matching the field could save about 3×.** If every bit-decomposition column disappeared, 48 columns would become 16 and 1,572,864 cells would become 524,288. This is an optimistic estimate, not something I built, and it is still 55× Poseidon2.
- **Native speed and proving cost rank differently.** Poseidon2 is 3.7× slower than SWIFFT-AVX2 natively but about 310× faster to prove.

## Problems found in review

While writing this report I checked the repository's documentation by running the code, and found the following.

| # | Problem | How it was confirmed | Effect |
|---|---|---|---|
| 1 | Connections between rows are not checked | Replacing the last output row with an unrelated `5 × 7 = 35` still proves and verifies | Not a proof of the whole hash |
| 2 | Poseidon2 proofs do not verify at the original settings | Adding the missing `verify` call gave `OodEvaluationMismatch`; it fails at `log_blowup` 1 and 2 and passes at 3 | The earlier 199,339 KB figure is not the cost of a valid proof |
| 3 | The claim that SWIFFT requires `log_blowup=2` is wrong | At 1, the honest trace still passes and all 5 forgeries are rejected | Earlier SWIFFT memory was higher than necessary |
| 4 | The claim that every measurement uses 1 KB is wrong | Memory runs used 1 KB for SWIFFT, 682 permutations for Keccak (about 85 KB) and 16,384 for Poseidon2 (about 512 KB). The SHA-256 cell count is also a fixed 16,384 rows | The earlier memory table cannot be used to compare circuits |
| 5 | Errors in the cost breakdown | BFLY has 35 bit-decomposition columns, not 34. The 13 columns assumed in the savings estimate cannot hold UNPACK | Bit decomposition 37.6% → 38.5%; estimated saving 3.7× → 3.0× |

Problem 1 can be reproduced with a test. Changing only the output value breaks that row's arithmetic and is rejected. Replacing the whole row with a correct multiplication such as `1 × 42 = 42` is accepted, so any chosen value can be placed in the output.

```bash
cargo test --release --lib known_gap
```

This test passing means the gap still exists. It is written to fail once the connections are constrained.

For problem 2, the likely reason is that Plonky3's Poseidon2 circuit declares a constraint degree of 7 and so needs a larger blowup. I have not traced the exact point of failure.

The numbers on this page take these problems into account. Problems 2–5 have been fixed in the repository's code and README. Problem 1 (connections between rows) remains, because it requires redesigning the circuit.

## Limitations

**Circuit**

- Nothing forces one gate's output to equal the next gate's input, and the input and hash result are not bound as public values. Adding these constraints will raise the cost of SWIFFT.
- Adding up the 16 values in NTT form is not part of the trace. The circuit also does not check that MULMOD and BFLY inputs are in 0–256.
- The forgery tests cover a few chosen cases. They do not prove soundness.

**SWIFFT setup**

- Original SWIFFT uses coefficients of 0 or 1 and takes 128 bytes at a time. This project uses a variant with coefficients 0–3 that takes 256 bytes, so the security analysis in the original paper does not carry over directly.
- Keys are regular values such as `(i + j) mod 257`. They are for performance measurement and do not give a secure hash.
- The 1 KB input is compressed as four separate 256-byte blocks. The results are never combined, so SWIFFT does less work than Keccak, which reduces the whole 1 KB to one value.

**Measurement**

- Everything ran in a container on one laptop. Times can be affected by power state and other programs.
- Poseidon2 takes field elements, not bytes. Treating 4 bytes as one element is an approximation.
- At 1 KB, row padding has a large effect: 30.5% for SWIFFT and 25% for Keccak. The ratios may change when many inputs are proved together.
- Using `log_blowup=3` everywhere makes conditions equal; it is not the fastest setting for each circuit.

## Next steps

1. Add constraints between rows and public inputs/outputs, then measure again
2. Compare cell counts using lookups for range checks instead of bit decomposition
3. Measure the cost of proving many inputs together
4. Measure the original SWIFFT setup, with 0/1 coefficients and random keys

## Reproducing

```bash
git clone https://github.com/seoyeon223/LatticeBench
cd LatticeBench
cargo test --release --lib                     # unit tests
cargo test --release --lib known_gap           # reproduce the forged output
cargo bench --bench hash_bench                 # native speed
cargo run --release --bin air_swifft_unified   # unified circuit and forgery tests
cargo run --release --bin trace_swifft         # cells, cost breakdown, memory
cargo run --release --bin mem_prove_keccak     # Keccak memory
cargo run --release --bin mem_prove_poseidon2  # Poseidon2 memory
cargo run --release --bin prove_bench          # proving and verification time
```

The table under "Proving cost (1 KB, same settings)" can be reproduced with `trace_swifft`, `mem_prove_*` and `prove_bench`. Times vary with the computer and its state.

*I used AI coding tools while developing this project, and Claude for the review, the re-measurement and the writing of this report.*
