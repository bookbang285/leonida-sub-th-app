Game covers for the app's game shelf (livesub/covers.py).

- `games.json` (private repo root) names one per game: `"cover": "gta6-1.jpg"`.
- Bare file names only: `^[a-z0-9][a-z0-9-]{0,40}\.(jpg|png)$`, JPEG or PNG, at most 400 KB, portrait 2:3 (e.g. 240x360).
- Names are versioned: the app never downloads a name it already has. To replace an image, add it under a new name (`gta6-2.jpg`) and change games.json; the app drops the old file from its cache.
