# Play analysis, Stage 2: real tracking inputs and video check

**Question:** when the code says "pass" or "turnover", did it really happen in the video?

## What changed from Stage 1

- Ran `play_analysis.py` with all three tracker files: `possession.csv`, `players.csv` and `track.csv`
  (Stage 1 used `possession.csv` only).
  - `players.csv` lets the code merge tracker ID breaks (1 on clip1, 4 on clip3).
  - `track.csv` adds pass distance and puck speed to every event.
- Ran it on a second clip, clip3 (the team's demo clip).
- Checked every event against the annotated video (`*_combined.mp4`).

The code itself did not change. Command used:

```
python play_analysis.py --possession <possession.csv> --players <players.csv> --track <track.csv> --out <folder> --clip clip1 --fps 59.94
```

## Results of the code

| | Clip1 (Stage 1) | Clip1 (Stage 2) | Clip3 (Stage 2) |
|---|---|---|---|
| Inputs | possession only | + players + track | + players + track |
| Plays | 8 | 8 | 8 |
| Touches | 21 | 20 | 24 |
| Passes | 3 | 3 | 10 |
| Turnovers | 2 | 2 | 6 |
| ID breaks merged | 0 | 1 | 4 |

## Video check (accuracy)

**Method:** each of the 28 events was checked in the annotated video at its exact frame and marked
correct or wrong (`event_check_video_validation.xlsx`). An AI first pass from video frames was used to
guide the check; every event was then watched and decided by Touhid.

| | Correct | Accuracy |
|---|---|---|
| **All events** | 13 of 28 | **46%** |
| Passes | 7 of 13 | 54% |
| Turnovers | 3 of 8 | 38% |
| Contests | 2 of 4 | 50% |
| Changes (team unknown) | 1 of 3 | 33% |
| Clip1 | 6 of 12 | 50% |
| Clip3 | 7 of 16 | 44% |

## Why events were wrong (15 wrong events)

| Cause | Events |
|---|---|
| Tracker changed a player's ID or flipped his team, so one skater looked like two | 8 |
| Puck bounced off the boards or a player and was counted as possession | 4 |
| Tracker gave the puck to the wrong nearby player | 2 |
| Other | 1 |

**Main finding:** 14 of the 15 errors come from the tracker's inputs (player IDs, team colours and
who holds the puck), not from the event rules. When the tracker identifies the players correctly,
the rules work. Better player IDs (Waqas's player-ID task: settings for 60 fps and ReID) should raise
accuracy the most.

## Files

| File | What it is |
|---|---|
| `clip1_results_v2/` | Clip1 with all inputs: touches, events, plays, team summary, play-by-play, timeline |
| `clip3_results/` | Same for clip3 |
| `event_check_video_validation.xlsx` | The 28 events, the video check (Correct? column) and notes |
