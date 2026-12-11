# Changelog

Add a section here for every release. The release workflow copies it to the GitHub release, and the website shows it under "What's new".

## v0.1.7 — 2026-12-10

### New
- Remote test machines: a "Remote test" menu in the sidebar opens a Windows, macOS 27 or Linux machine in your browser, with N.E.X.U.S. already on it. The machines need a password: use "Ask for the password" in the menu (or email nexus.ai.github@gmail.com) and say your name.

### Fixed
- On Mac and Linux, the app now says where your keys are really kept (the macOS Keychain or your system's keyring), not "Windows Credential Manager".
- A fresh install no longer says "2 providers connected": Cloud 2 and Cloud 3 only count as connected once they have a key (servers on your own computer or network, like Ollama, still need none). In Settings they show "Needs a key" until then.

## v0.1.6 — 2026-12-09

### New
- Attach pictures and text files to a chat: use the paperclip, paste a picture, or drop files on the chat. Pictures need Advanced mode and an AI model that can see them; text files (txt, md, code, csv, json…) also work in Basic mode.
- A Feedback button in the sidebar opens your mail app with a message ready to send.

### Fixed
- If a message fails to send, your text and attachments are put back in the box.

## v0.1.5 — 2026-12-08

### Changed
- A new update screen: a progress ring fills around the atom.
- Updates are now automatic and silent: the app installs a new version by itself when it starts. The Windows MSI and Linux .deb/.rpm installs still ask, because they need your password.

## v0.1.4 — 2026-12-08

### Fixed
- Agents such as Atlas now answer and are labelled as themselves instead of Nexus.

### Changed
- Agents are hidden in Basic mode, where answers always come from Nexus. Switch to Advanced mode to use them.

## v0.1.3 — 2026-12-07

### New
- **Basic mode:** chat with no API keys. Sign in once under Settings → Basic.
- **Advanced mode:** your own API keys and models, as before.
- **Automatic updates:** the app now tells you when a new version is out and installs it with one click.

### Changed
- Connectors now show "Coming soon", with token setup under "Advanced setup".

## v0.1.1 — 2026-12-06

### Fixed
- macOS builds are now ad-hoc signed, to help with the "app is damaged" message.

## v0.1.0 — 2026-12-06

### First release
- Chat with several AI providers and automatic fallback.
- Agents, knowledge base, missions and image generation.
- Hands-free voice conversation with voice personalities.
- Plug-ins, and read-only connectors for GitHub, Google, Notion, Linear and Slack.
- Installers for Windows, macOS, Linux and Raspberry Pi OS, with an animated atom splash screen.
