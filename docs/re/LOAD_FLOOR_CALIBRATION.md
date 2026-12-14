# Load-floor calibration on this host (PB-785 (c))

What the shipped 10x load floor actually reads on the machine the suite runs on, measured at the
default floor — `env -u OPENCHQ_LOAD_HEADROOM`, never a lowered value labelled 10x.

The floor itself is unchanged at 10x: `web/test/loadfloor.mjs` holds `SHIPPED_LOAD_FLOOR = 10`, and
`web/test/nodes/load_test.mjs` aliases it as `DEFAULT_HEADROOM` (PB-785 (d); one pin since PB-803, so
this note quotes the same number the suite stamps and `gate-suite.sh` reads). This note exists so the
next decision about this host class is made on numbers.

## Host class

- CPU 13th Gen Intel(R) Core(TM) i9-13900KF, 32 logical cpus, cpufreq `cpuinfo_max_freq` 6000000 kHz.
- `load_test`'s own bench pair on this box: cores 0,1 (busy 6-7% over a 3.0 s window, threshold 35%).
- Session load1 at the three runs: 2.78 / 2.82 / 2.75; iowait baseline 12% / 11% / 14%.
- `box-quiet.sh` rc 0 immediately before each run (`/mnt/nas/host-ops/openchq/box-quiet.sh`).

## Three runs, 2026-12-14 (EST), default floor

Each line is the leg's own `load_test: sample` output, verbatim. `load_test` takes up to two
samples and grades the better one.

    run 1  box_quiet rc 0  load1 2.78  iowait 12%
      sample 1/2  tick 10.4x / round 10.1x   clears
      verdict: ONE_CTX_OK

    run 2  box_quiet rc 0  load1 2.82  iowait 11%
      sample 1/2  tick 10.0x / round 10.1x   short of >10x
      sample 2/2  tick 10.1x / round  9.7x   short of >10x
      verdict: ONE_CTX_FAIL  tick headroom 10x, need >10x (best of 2: sample 1)

    run 3  box_quiet rc 0  load1 2.75  iowait 14%
      sample 1/2  tick  7.7x / round 10.0x   short of >10x
      sample 2/2  tick 10.2x / round  9.7x   short of >10x
      verdict: ONE_CTX_FAIL  round headroom 9.7x, need >10x (best of 2: sample 2)

## Reading

- The median reading of the three is tick 10.0-10.4x / round 9.7-10.1x: the box sits **on** the bar,
  not above it. One run clears, two do not, and the deciding sample flips between tick and round.
- The 7.7x tick in run 3 sample 1 is a spike, not the host's level: the same box read 10.2x tick
  eleven seconds later with load1 3.04 and iowait 13%. A single-sample grade would have called this
  host broken; best-of-2 with both readings printed is why it does not.
- This is the DECLARED host-calibration red the PM already carries for this box (PM 15846 §5 /
  15849 §2). PB-785 does not paper it: the suite still fails the leg here, and the failure is
  reported with the floor beside the count.
- Whether to lower the floor for this host class is a later decision, taken on these numbers
  (PB-785 (d)). Nothing here changes the constant.

## Re-running

    bash /mnt/nas/host-ops/openchq/box-quiet.sh; echo rc=$?
    env -u OPENCHQ_LOAD_HEADROOM node web/test/run-one-node.mjs . load_test.mjs

A suite run in a shell that still has `OPENCHQ_LOAD_HEADROOM` set prints no `WEB_OK` and exits
non-zero (`web/test/loadfloor.mjs`); the summary always prints `load floor Nx (source: default|env)`.
