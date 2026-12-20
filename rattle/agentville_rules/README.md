# agentville_rules (Rattle experiment)

The core relationship rules of Agentville, written in
[Rattle](https://github.com/anthropics/rattle) with contracts that the compiler proves.
The app itself is still TypeScript; this crate is a side experiment and is **not used by it**.

> **Status: not compiled.** This code was written without access to a Rattle toolchain,
> so it has never been built or proven. Expect to fix syntax and to finish some proofs by hand
> when you first build it. Rattle is a research preview: don't depend on it.

## What it proves

| Function | Rule (as a contract) | TypeScript original |
| --- | --- | --- |
| `adjust` | warmth stays in 0..=200 | `clampNum(... , -100, 100)` in `src/sim/world.ts` |
| `standing` | matches the five standings, always ≤ 4 | `standing` in `src/sim/social.ts` |
| `may_date` | **never** minors, relatives, or anyone already in a bond | `milestonesFor` → `start_dating` |
| `may_marry` | only two adults already dating each other, never relatives | `milestonesFor` → `get_married` |
| `may_have_child` | never relatives, never while already expecting, at most four children | `milestonesFor` → `decide_to_have_child` |

Affinity (-100..100) is stored as *warmth* = affinity + 100, so it fits a `u8`.
The thresholds are translated one for one: for example "average affinity ≤ -40" becomes
"sum of warmth ≤ 120".

Each function has two `ensures`: one says it computes exactly the maths in `specs/Lib.antt`;
the other states the safety rule directly, so it can be read without the spec.

## Building

Rattle runs on x86-64 Linux. Build its compiler as its README describes, then edit the path in
`MODULE.bazel` to point at your checkout and run, from this folder:

```sh
bazel build //:agentville_rules
```

`proofs/Lib.antt` only sets the automatic tactic. Any goal it can't close is printed by the build;
write that proof in `proofs/Lib.antt` (the build tells you the record and field names).
