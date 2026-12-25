# Foundation test harness

Phase 2 tests are intentionally independent from the running Vite application. They exercise the shared domain contracts with Node's test runner through the repository's existing `tsx` toolchain:

```powershell
cd frontend
npx tsx --test ../tests/foundation/domain-contracts.test.ts
```

The harness will grow with contract, authorization, and compatibility tests before Phase 3. No production route or feature is imported by these tests.

