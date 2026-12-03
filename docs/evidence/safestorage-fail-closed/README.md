# Fail-closed secret storage — Settings warning

Before = Settings > AI & Models with no encryption warning (same layout as `main`).
After = this branch, Linux without a keyring (`safeStorage.isEncryptionAvailable()` is false).

Action: open **Settings**, stay on **AI & Models**.

| Before | After |
| --- | --- |
| ![Before](before-settings-ai-encryption-unavailable.png) | ![After](after-settings-ai-encryption-unavailable.png) |
| No banner. Secrets would have been written as plaintext. | An alert says credentials cannot be saved. Keys and ChatGPT tokens stay in memory until quit. |
