# Lock Screen Quiz

Lock Screen Quiz is a GNOME Shell extension that can block the session with a quiz before a user can continue. It targets kid-friendly usage so screen time starts with a short quiz.

## Settings
- Allow Skip Quiz: lets the quiz be bypassed.
- Lock Interval: how often the quiz lock activates (Never, 15 minutes, 30 minutes, 1h, 2h, 4h, 6h, 8h).
- Preferred Language: selects which questions file is loaded for the quiz.
- Testing Mode: shows a top panel indicator that opens a full-screen test overlay.
- Secondary Monitors: show the quiz only on the primary display or mirror it.
- Question Count: how many questions are asked per quiz session.
- Pass Percent: percent of correct answers required to pass the quiz.

Timing behavior:
The extension checks every 5 minutes and on unlock whether the time since the last quiz completion exceeds the Lock Interval. If the interval has elapsed, the quiz is shown.

## Development
Extension path:
`~/.local/share/gnome-shell/extensions/lock-screen-quiz@gudlenieks.lv/`

Recompile schemas after changes:
```bash
glib-compile-schemas ~/.local/share/gnome-shell/extensions/lock-screen-quiz@gudlenieks.lv/schemas
```

Enable the extension:
```bash
gnome-extensions enable lock-screen-quiz@gudlenieks.lv
```

Quiz questions data:
`data/<lang>.questions.json` (e.g. `data/en.questions.json`, `data/lv.questions.json`)
Fallback: `data/questions.json`

Questions file selection order:
1. `data/<locale>.questions.json` (e.g. `en_US.questions.json`)
2. `data/<language>.questions.json` (e.g. `en.questions.json`)
3. `data/questions.json`

Question format (supported types: `choice`, `image`, `language-word-decode`):
```json
[
  {
    "id": "math-add-1",
    "type": "choice",
    "question": "What is 7 + 5?",
    "correct": "12",
    "wrong": ["10", "11", "13", "14"],
    "explanation": "7 + 5 = 12."
  }
]
```

Image question example (image path can be absolute or relative to the extension root):
```json
[
  {
    "id": "flags-lv",
    "type": "image",
    "question": "Which flag is Latvia?",
    "image": "data/images/flags.png",
    "correct": "Latvia",
    "wrong": ["Austria", "Lithuania", "Poland"]
  }
]
```

Language word decode example:
```json
[
  {
    "id": "word-decode-1",
    "type": "language-word-decode",
    "question": "Decode given word!",
    "native_language": "lv",
    "foreign_language": "en",
    "native_word": "kaķis",
    "foreign_word": "cat",
    "explanation": "Kaķis means cat."
  }
]
```

Language word decode interaction:
- Click a letter tile to place it into the first empty slot.
- Drag a letter tile into a slot to place it there.
- Drag a placed tile back into the pool row to remove it from the slot.

Quiz selection rules:
- Question order is shuffled per quiz.
- Wrong answers are shuffled and only 3 are picked.
- Correct answer is added and all answers are shuffled for display.
- Language word decode questions shuffle the letters of the foreign word.
- Questions answered correctly are skipped until all are correct; then stats reset.

Check logs:
```bash
journalctl --user -f | rg lock-screen-quiz
```

Enable debug logs:
```bash
G_MESSAGES_DEBUG=lock-screen-quiz dbus-run-session -- gnome-shell --nested --wayland
```

## Changelog
### Version 1
- Added JSON-based quiz question loading.
- Added quiz pass criteria (question count + pass percent).
- Added unlock + periodic checks based on last quiz completion.
