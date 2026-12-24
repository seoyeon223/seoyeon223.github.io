---
layout: page
title: LatticeBench
permalink: /en/projects/latticebench/
alt_url: /projects/latticebench/
---

A research project measuring what it costs to compute SWIFFT, a lattice-based hash, inside a zero-knowledge proof system (STARK). It includes a SWIFFT circuit built on Plonky3, compared with Keccak-256, Poseidon2 and SHA-256.

- GitHub: [seoyeon223/LatticeBench](https://github.com/seoyeon223/LatticeBench)

| Period | May 2026 – Sep 2026 (re-measured Dec 2026) |
| Type | Personal project carried out while an undergraduate researcher, open source (MIT / Apache-2.0) |
| Use of AI | AI coding tools helped write the code |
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

## Why this matters

Zero-knowledge proof systems show that a computation was done correctly using a short proof. The result can be checked without repeating the work, which is useful for blockchain rollups, identity proofs and outsourced computation.

Hashing is often the bottleneck in these systems. Merkle trees over large data, and recursive proofs that verify one proof inside another, both compute a very large number of hashes. But **a hash that is fast on a CPU is not necessarily easy to prove.** The choice of hash has a large effect on the total cost.

Two families are mainly used today.

| Family | Examples | Strength | Weakness |
|---|---|---|---|
| Standard hashes | SHA-256, Keccak | Long analyzed, fast on CPUs | Many bit operations, so expensive to prove |
| Proof-friendly hashes | Poseidon2 | Very cheap to prove | Newer designs with a shorter history of analysis |

Lattice-based hashes are a third candidate. Their collision resistance can be argued from a well-known mathematical problem, and they mostly add and multiply. This project **builds that candidate as a real circuit and measures its cost.**

### Where the results are useful

- **Choosing a hash**: everything was measured in one framework at the same settings, so the results give an estimate of what a lattice hash would cost inside a proof system.
- **Finding what to improve**: cells were counted by purpose, not just in total. Range checks turned out to cost far more than the multiplications, which shows what to reduce first.
- **Other lattice cryptography**: the post-quantum standards ML-KEM (q = 3329) and ML-DSA (q = 8380417) also use moduli that differ from the proof system's field. Proving their arithmetic raises the same problem that this project's modular multiplication gate solves.
- **A benchmark review example**: the project documents, with ways to reproduce them, a case where the cost of proofs that did not verify was being measured, and a case where the output could be forged although every row was correct.

## Background

### Collision resistance and lattices

A hash function shrinks a long input to a short value. Two different inputs with the same value are a collision, and a hash is collision resistant if collisions are hard to find. Merkle trees depend on this property.

The reason to trust SHA-256 is that it has withstood many years of analysis. Lattice-based hashes use a different argument: finding a collision means solving a problem of the form "find a solution with small coefficients", known as SIS (Short Integer Solution).

If two inputs x and y collide in SWIFFT, then:

```
a₁·x₁ + … + a₁₆·x₁₆ = a₁·y₁ + … + a₁₆·y₁₆   (mod 257)
→ a₁·(x₁ − y₁) + … + a₁₆·(x₁₆ − y₁₆) = 0     (mod 257)
```

Input coefficients are small, so the differences x − y are small too. **Finding a collision therefore means finding a small solution.** The SWIFFT paper connects this problem to worst-case lattice problems. That connection is a theoretical argument for growing parameters; the security of one specific parameter set still has to be judged against known attacks.

SWIFFT also has a weakness. As the equation shows, it is **linear**: the hash of a sum of inputs equals the sum of the hashes, as long as the added coefficients stay in the input range. It can serve where collision resistance is needed, but not where the output must look random.

### Definition of SWIFFT

SWIFFT multiplies fixed key polynomials a₁ … a₁₆ by input polynomials x₁ … x₁₆ and adds the products.

```
H(x) = a₁·x₁ + a₂·x₂ + … + a₁₆·x₁₆     (coefficients mod 257, X⁶⁴ = −1)
```

| Symbol | Value | Meaning |
|---|---|---|
| q | 257 | Modulus for the coefficients; 2⁸ + 1 makes reduction easy |
| N | 64 | Coefficients per polynomial |
| m | 16 | Number of input polynomials |

With this project's setup, a 2,048-bit input becomes 64 coefficients mod 257, about 512 bits.

### NTT

Multiplying two polynomials with 64 coefficients directly takes 64 × 64 = 4,096 coefficient multiplications. The NTT (Number Theoretic Transform) is a Fourier transform over integers modulo a prime. After the transform, multiplication becomes **64 products of matching positions**, and the transform itself takes only 192 small steps called butterflies (6 stages × 32).

A plain NTT multiplies with the rule X⁶⁴ = 1. To get the X⁶⁴ = −1 that SWIFFT needs, coefficient j is multiplied by ψʲ before the transform and by ψ⁻ʲ after the inverse. These steps are called the twist and untwist.

| Constant | Value | Property |
|---|---|---|
| ψ | 9 | 9⁶⁴ ≡ −1 (mod 257) |
| ω = ψ² | 81 | 81⁶⁴ ≡ 1 (mod 257); the root used in the NTT |
| ψ⁻¹ | 200 | 9 × 200 ≡ 1 (mod 257) |
| 64⁻¹ | 253 | Multiplied in after the inverse transform |

### STARK and AIR

A STARK proves that a computation is correct in these steps.

| Step | What happens |
|---|---|
| 1. Trace | Write the computation as a table (row = step, column = value) |
| 2. Constraints (AIR) | Choose expressions that must be 0 if the table is correct |
| 3. Polynomials | Turn columns into polynomials, evaluate them on a larger domain, and commit to the values with a Merkle tree |
| 4. FRI | Check at random points that the committed values really come from low-degree polynomials |

For example, if a cell `b` must be 0 or 1, the constraint is `b × b − b = 0`. Only 0 and 1 satisfy it.

| Term | Meaning | Effect on cost |
|---|---|---|
| Cell | One entry in the trace table | More cells mean more data to transform and hash |
| Constraint degree | How many values are multiplied together in a constraint | A higher degree needs extra polynomials in the proof |
| `log_blowup` | How much larger the evaluation domain is, as a power of two | Each step up doubles the domain |
| Queries | Number of random checks in FRI | More checks give more security and a larger proof |

STARK security rests on hash functions, so unlike proofs based on elliptic curves, STARKs are considered usable against known quantum attacks.

The proof settings in this project show only that a computation is correct. **Hiding the input (the zero-knowledge property) is not enabled.** It requires separate settings and costs more.

### Field mismatch

Every value in a STARK is a remainder modulo one prime p. This project uses the BabyBear field (p = 2³¹ − 2²⁷ + 1). Since p − 1 = 15 × 2²⁷, transforms of power-of-two length are fast, and values fit in 32 bits.

Additions and multiplications in the circuit are automatically done mod p, but SWIFFT needs mod 257. The circuit cannot directly take a remainder by 257, so it has to record the quotient and remainder and check them. This difference is the largest cause of the cost measured in this project.

## Research questions

SWIFFT mostly adds and multiplies, so it looks like a better fit for proof circuits than Keccak or SHA-256 with their many bit operations. With the field mismatch included, though, the outcome is hard to predict. The project set out to answer three questions.

1. How does the cost of proving SWIFFT compare with Keccak and Poseidon2?
2. Which part of the circuit does that cost come from?
3. Do CPU speed and proving cost rank the hashes in the same order?

| Measurement | Meaning | Method |
|---|---|---|
| Native speed | Time to hash on an ordinary CPU | Criterion |
| Trace size | Number of cells in the table recording the computation to prove | rows × columns |
| Proving memory | Peak heap from trace generation through proving | dhat |
| Proving time | Time to produce the proof | wall clock |

## What is compared

| Hash | Native implementation | Proof circuit |
|---|---|---|
| SWIFFT | Three written for this project (Naive, Scalar, AVX2) | Written for this project, 48 columns |
| Keccak-256 | `p3-keccak` | Official Plonky3 circuit, 2,633 columns |
| Poseidon2 | `p3-baby-bear` (width 16) | Official Plonky3 circuit, 298 columns |
| SHA-256 | `p3-sha256` | Synthetic circuit with bit decomposition and XOR only, 97 columns |

Apart from SHA-256, the three circuits have very different table shapes.

- **Keccak** spreads its 1,600-bit state out bit by bit. The table is 2,633 columns wide and uses 24 rows per permutation, one per round.
- **Poseidon2** fits one permutation in one row. Its 298 columns are 16 inputs, 8 full rounds of 32 columns and 13 partial rounds of 2. Every value is a BabyBear element from the start, so no bit decomposition is needed.
- **SWIFFT** puts one small operation in each row. The table is only 48 columns wide but needs 5,696 rows per block.

The SHA-256 circuit has no modular addition, rotations, Ch/Maj or message schedule. It does not represent the proving cost of real SHA-256, so it is left out of the circuit comparisons below.

## How it was developed

Instead of building the full circuit at once, a simple implementation came first to serve as the reference, and each later step was compared against it.

| Order | Built | Details |
|---|---|---|
| 1 | Direct implementation | O(N²) polynomial multiplication (Naive) |
| 2 | Fast implementations | NTT, then AVX2, checked against step 1 |
| 3 | One circuit per gate | UNPACK, MULMOD and BFLY: prove, verify, try forgeries |
| 4 | Unified circuit | Three gates in one table, chosen by selectors |
| 5 | Full trace | 1 KB input; output computation checked against step 1 |
| 6 | Measurement | Speed, cells, memory, cost breakdown per gate |

Mistakes in fast implementations and circuits are easy to miss. The slow Naive version follows the definition exactly, so the others are checked for identical results on random inputs.

### 1) SWIFFT implementations

![Processing one 256-byte block: splitting into 2 bits takes 256 rows, the twist 1,024, the NTT 3,072 and multiplication by the key 1,024; the 16 results are added, then the inverse NTT takes 256 rows and the untwist 64, giving 64 output coefficients]({{ '/assets/img/latticebench-flow-en.svg' | relative_url }})

A 256-byte block is cut into 2-bit pieces to form 16 polynomials with coefficients 0–3. Each is multiplied by a key polynomial and the products are added.

| Implementation | Approach |
|---|---|
| Naive | O(N²) multiplication straight from the definition; the reference for the others |
| Scalar | O(N log N) with a Stockham NTT; key NTTs are precomputed |
| AVX2 | First 3 of 6 NTT stages scalar; last 3 stages and pointwise products 8 at a time. Falls back to scalar without AVX2 |

**Reduction without division**

Division is slow, and AVX2 has no integer division instruction. Because 257 = 2⁸ + 1, division can be avoided: 256 ≡ −1 (mod 257), so

```
x = 256·hi + lo  ≡  lo − hi   (mod 257)

e.g. x = 200 × 200 = 40,000 = 256 × 156 + 64
     64 − 156 = −92  →  −92 + 257 = 165       (40,000 mod 257 = 165)
```

A product of two coefficients is at most 256 × 256 = 65,536, and in that range `lo − hi` always lies between −256 and 255. Adding 257 once when the result is negative is enough. A mask made from the sign bit does this without a branch.

**Stockham NTT**

The common Cooley–Tukey method needs a separate bit-reversal step to reorder coefficients. Stockham alternates between two buffers and keeps the order correct along the way, so that step disappears. It also reads and writes memory in sequence, which suits SIMD.

**Only one inverse transform**

The NTT is linear, so adding transformed values and converting back gives the same result. All 16 products are added in NTT form and converted back once, which cuts inverse transforms from 16 per block to 1.

The AVX2 version also postpones reduction while adding. Each term is at most 256, so 16 of them never exceed 4,096, and one reduction at the end is enough.

**Why the first 3 stages are scalar**

In the first 3 NTT stages, a group has 1, 2 or 4 butterflies. Filling an AVX2 register that handles 8 values would need extra shuffling, which reduces the gain. The last 3 stages have groups of 8, 16 and 32, so consecutive values can be loaded directly.

**Bugs fixed during development**

| Bug | Effect | What prevents it now |
|---|---|---|
| Scalar returned the value from before the untwist | Output differed from the SWIFFT definition | 200 random keys and inputs compared with the definition |
| An early AVX2 NTT was missing stages | Forward and inverse transforms did not match | AVX2 and scalar results compared 100 times |
| Naive accumulated in 32 bits | Possible overflow on out-of-range inputs | Regression test with maximum values |

### 2) Proof circuit

Each row is one gate. Exactly one of three selectors is 1, which decides the gate type.

| Gate | Job | Main constraints | Count |
|---|---|---|---|
| UNPACK | Split a byte into four 2-bit coefficients | Every bit is 0 or 1; recombining gives the byte | 13 |
| MULMOD | u · f mod 257 | `prod = 257k + r`, r in 0–256 | 22 |
| BFLY | NTT butterfly | Product, remainder, and ranges of the sum and difference | 48 |
| Selectors | Choose the gate | Each 0 or 1, sum equal to 1 | 4 |

**Column layout**

The three gates share the same 48 columns. The width is set by BFLY, the largest gate, so the others leave columns unused.

| Gate | Selectors | Values the arithmetic needs | Bit decomposition | Unused |
|---|---|---|---|---|
| UNPACK | 3 | 13 | 0 | 32 |
| MULMOD | 3 | 5 | 17 | 23 |
| BFLY | 3 | 10 | 35 | 0 |

Splitting into bits is UNPACK's actual job, so its bits are counted as values the arithmetic needs.

**Proving a remainder**

MULMOD records a quotient k and remainder r in the trace and checks two equations.

```
prod = u × f
prod = 257 × k + r
```

That is not enough. For 15 × 20 = 300 the correct answer is k = 1, r = 43, but k = 0, r = 300 satisfies both equations as well. A **range constraint keeping r in 0–256** is essential.

A circuit has no direct "less than" operation, so r is split into bits. Because 256 does not fit in 8 bits, r is divided into its low 8 bits (`r_low`) and a top bit (`r_top`).

```
each bit b:   b × b − b = 0           → 0 or 1
r = r_low + 256 × r_top
r_top × r_low = 0                      → if r_top is 1, r is exactly 256
```

Without the last equation r could be as large as 511. The quotient k is limited to 8 bits as well. Then 257k + r is at most 65,791, far below p, so the equation cannot hold by wrapping around mod p.

**Butterfly**

BFLY computes v = w · b mod 257, then a + v and a − v.

```
lo = a + v − 257 × flo      (flo: 1 if the sum reached 257)
hi = a − v + 257 × fhi      (fhi: 1 if the difference went negative)
```

With 9 bits each for v, lo and hi and 8 bits for the quotient, **bit decomposition alone takes 35 columns**, 3.5 times the 10 columns the arithmetic needs. This gate makes up more than half of all rows, which is why bit decomposition is the largest cost.

**Selectors and constraint degree**

Every gate constraint C is multiplied by its selector: `selector × C = 0`. In rows of other gates the selector is 0 and the constraint is switched off. Without the rule that the selectors add up to 1, setting all of them to 0 would avoid every check.

Gate constraints have degree 2 at most, and multiplying by a selector makes them degree 3. Leftover rows cannot simply be all zeros, because the selectors would then add up to 0. They are filled with UNPACK rows that split the byte 0.

### 3) Counting rows

The number of rows per block follows directly from the algorithm.

| Step | Gate | Calculation | Rows |
|---|---|---|---|
| Split bytes | UNPACK | 256 bytes | 256 |
| Twist | MULMOD | 16 × 64 | 1,024 |
| Forward transform | BFLY | 16 × 6 stages × 32 | 3,072 |
| Multiply by key | MULMOD | 16 × 64 | 1,024 |
| Inverse transform | BFLY | 6 stages × 32 | 192 |
| Multiply by 64⁻¹ | MULMOD | 64 | 64 |
| Untwist | MULMOD | 64 | 64 |
| Total | | | 5,696 |

1 KB is 4 blocks, or 22,784 rows, which becomes 32,768 after rounding up to a power of two. The key NTTs are public values anyone can precompute, so they are not in the trace.

While generating the trace, the program counts rows by gate and purpose, and the columns are divided as in the table above to show where the cost comes from.

### 4) Measurement design

| Item | Choice | Reason |
|---|---|---|
| Input | 1 KB | 4 SWIFFT blocks, 8 Keccak permutations, about 32 Poseidon2 permutations |
| Proof settings | `log_blowup=3`, 100 queries, no proof of work | The smallest common `log_blowup` at which all three circuits verify |
| Hash for Merkle trees and challenges | Keccak-256 throughout | Keeps everything except the circuit under test the same |
| Memory and time | Measured in separate programs | The memory profiler slows allocation and would distort times |
| Time | Median of 10 after one warm-up | Reduces the effect of outliers |
| Verification | Nothing is saved if it fails | Keeps the cost of invalid proofs out of the results |
| Library | Plonky3 pinned to one commit | Allows measuring the same code again |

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

AVX2 handles 8 values at once but gives only 2.2×, probably because the first 3 NTT stages, byte splitting and the twist are still scalar.

### Trace size (1 KB)

| Circuit | Rows × columns | Cells | Cells per byte | vs. Poseidon2 |
|---|---|---|---|---|
| SWIFFT (4 blocks) | 32,768 × 48 | 1,572,864 | 1,536 | 165× |
| Keccak (8 permutations) | 256 × 2,633 | 674,048 | 658 | 71× |
| Poseidon2 (32 permutations) | 32 × 298 | 9,536 | 9.3 | 1× |

Counting only the rows actually used, without padding:

| Circuit | Rows used | Cells | Cells per byte |
|---|---|---|---|
| SWIFFT | 22,784 | 1,093,632 | 1,068 |
| Keccak | 192 | 505,536 | 494 |
| Poseidon2 | 32 | 9,536 | 9.3 |

The gap between SWIFFT and Keccak only shrinks from 2.3× to 2.2×. Padding does not change their order.

### Proving cost (1 KB, same settings)

The original measurements used different input sizes and settings per circuit, so they could not be compared directly. I measured again with settings under which all three circuits verify (`log_blowup=3`, 100 queries, `cap_height=0`). Times are medians of 10 proofs and do not include trace generation.

| Circuit | Proving time | Verification time | Peak memory |
|---|---|---|---|
| SWIFFT | 1,057 ms | 7.8 ms | 108,494 KB |
| Keccak | 178 ms | 11.8 ms | 25,289 KB |
| Poseidon2 | 3.4 ms | 2.6 ms | 708 KB |

SWIFFT has 2.3× the cells of Keccak but takes 5.9× the proving time, so cell count alone does not determine cost. The likely reason is that SWIFFT has 128× as many rows, which makes transforms longer and adds Merkle tree leaves. I have not timed the individual stages to confirm this.

Verification is the other way round: Keccak takes longer. Each query has to check every column of a row, which probably penalizes Keccak's 2,633 columns.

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

**Answers to the research questions**

1. SWIFFT costs more to prove than Keccak and far more than Poseidon2, even in the current circuit without connection constraints.
2. The largest cost is not multiplication but the bit decomposition that shows remainders are in range.
3. CPU speed and proving cost rank the hashes differently.

**In more detail**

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

![In the honest case the result c of an earlier row carries over into the output row; in the forged case the output row is replaced by 1 × 42 = 42. The arithmetic in every row is correct in both cases, so both pass verification]({{ '/assets/img/latticebench-gap-en.svg' | relative_url }})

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

### 1) Constraints between rows

This is the first problem to solve. There are two approaches to consider.

| Approach | Idea | Expected trade-off |
|---|---|---|
| Memory style | Number every value and use a permutation or lookup argument such as LogUp to check that the values produced match the values used | Keeps the current gates almost unchanged; adds columns for numbers and running totals |
| Wide rows | Put a whole NTT stage in one row and constrain the next row to use its values | Simple connections; many more columns, and a new circuit design because the layout changes at each stage |

Constraints binding the input and hash result to public values, and the addition of the 16 values in NTT form, also have to be included. When this is done, the forged-output test should fail.

### 2) Reducing cost

- **Range checks by lookup**: instead of splitting into 9 bits, check that a value appears in a table of 0–256. This removes bit columns but adds lookup columns, so it has to be built and compared.
- **Postponed range checks**: as in the native code, add several times and reduce once. The range has to be worked out so that values never exceed p.
- **Using spare columns**: UNPACK and MULMOD rows leave 32 and 23 columns unused. Two MULMODs in one row would reduce the row count.

### 3) Wider measurements

- The cost of proving many inputs together
- The original SWIFFT setup, with 0/1 coefficients and random keys
- Time per proving stage (transforms, Merkle trees, FRI)

## Code layout and reproduction

| Location | Contents |
|---|---|
| `src/swifft/naive.rs`, `ntt.rs`, `simd.rs` | The three SWIFFT implementations |
| `src/swifft/air.rs` | Unified circuit, trace generation, forged-output tests |
| `src/bin/air_*.rs` | Single-gate circuits and forgery tests |
| `src/bin/trace_*.rs` | Cell counts and cost breakdown |
| `src/bin/mem_prove_*.rs`, `prove_bench.rs` | Proving memory and time |
| `dashboard/app.py` | Streamlit dashboard for the results |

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

## References

- Lyubashevsky, Micciancio, Peikert, Rosen, [SWIFFT: A Modest Proposal for FFT Hashing](https://link.springer.com/chapter/10.1007/978-3-540-71039-4_4), FSE 2008
- Ben-Sasson et al., [Scalable, transparent, and post-quantum secure computational integrity](https://eprint.iacr.org/2018/046), 2018 (STARK)
- Grassi, Khovratovich, Schofnegger, [Poseidon2: A Faster Version of the Poseidon Hash Function](https://eprint.iacr.org/2023/323), 2023
- Haböck, [Multivariate lookups based on logarithmic derivatives](https://eprint.iacr.org/2022/1530), 2022 (LogUp)
- [Plonky3](https://github.com/Plonky3/Plonky3)

*This is a personal project; AI coding tools helped write the code during development. Claude was used for the December 2026 review and re-measurement and for writing this report.*
