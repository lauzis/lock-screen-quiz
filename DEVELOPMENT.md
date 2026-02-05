# Development Notes

## Quick Commands
Recompile schemas:
```bash
glib-compile-schemas ~/.local/share/gnome-shell/extensions/lock-screen-quiz@gudlenieks.lv/schemas
```

Enable:
```bash
gnome-extensions enable lock-screen-quiz@gudlenieks.lv
```

Disable:
```bash
gnome-extensions disable lock-screen-quiz@gudlenieks.lv
```

Logs:
```bash
journalctl -f -o cat /usr/bin/gnome-shell | grep lock-screen-quiz
```

## Nested GNOME Shell (Testing)
On GNOME 46, use a nested Wayland session:
```bash
gnome-shell --nested --wayland
```

If you run into DBus conflicts, start with a fresh bus:
```bash
dbus-run-session -- gnome-shell --nested --wayland
```

Then enable the extension inside the nested session:
```bash
gnome-extensions enable lock-screen-quiz@gudlenieks.lv
```

## Files
Main entry point:
`lock-screen-quiz@gudlenieks.lv/extension.js`

Preferences UI:
`lock-screen-quiz@gudlenieks.lv/prefs.js`

Schema:
`lock-screen-quiz@gudlenieks.lv/schemas/org.gnome.shell.extensions.lock-screen-quiz.gschema.xml`
