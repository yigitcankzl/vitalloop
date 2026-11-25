// README.md's "Verify in 2 minutes": the three commands, from the repository root (the home page's closing section and the fault wall)
export const VERIFY: [cmd: string, what: string][] = [
  ['scripts/demo.sh', 'replay the recorded QNX runs in a browser, no QNX needed'],
  ['cmake -B build -DCMAKE_BUILD_TYPE=Release && cmake --build build -j && ctest --test-dir build', 'host checks for every therapy, about 1 min'],
  ['python3 tests/claims_check.py', 'the headline numbers against the recordings they cite'],
];
