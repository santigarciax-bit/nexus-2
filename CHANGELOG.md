# Changelog

Add a section here for every release. The release workflow copies it to the GitHub release, and the website shows it under "What's new".

## v0.1.9 — 2026-12-23

### New
- Atom 1 BigBang is the one built-in AI, with web search and no key needed.
- Sign in with an account that stays on your device.
- Builds for Android (`.apk`) and a web app that installs from the browser on phones and tablets. Small screens get a compact layout with bigger touch targets.
- The window can be made much smaller, so it fits small laptops and half-screen layouts.

### Fixed
- The web app's install icons were missing; Android can now offer to install it.
- The web app turns to any orientation and starts on older phones and tablets.

## v0.1.8 — 2026-12-13

### New
- AI replies show their formatting (headings, lists, bold, code) instead of raw symbols. Links are shown as text.
- The message box takes several lines: Enter sends, Shift+Enter starts a new line.
- Saved keys for Cloud 2 and Cloud 3 can be removed.

### Fixed
- A reply that arrives after you opened another chat no longer pulls you back to the first one.
- Deleting a chat now asks for a second click.
- Attaching more than 6 files says how many were left out.
- In Basic mode the dashboard shows your sign-in instead of asking for keys, and the status dot is grey when nothing is connected.
- A key is no longer cleared from the box when saving it fails.
- The Voice settings text now matches the voice you picked.
- Long feedback keeps the version details, and says when email will cut it off.
- Disconnecting a Google card says it disconnects Gmail, Calendar and Drive together; the setup steps now avoid the weekly sign-out.
- The Linux installer adds the AppImage to the applications menu.
- Website: download buttons no longer point at an old version, and the test-machines page no longer runs into GitHub's hourly limit.
- Dates and times are shown in your local time, not UTC.
- A web-hook plug-in only runs, and can only be saved, with an https:// address (or http:// on this computer). Look-alike addresses are refused, for web hooks and AI services alike, and a redirect can never move a web hook onto plain http.
- If an online voice fails partway, the system voice carries on from there instead of starting over. If the computer has no system voice, the Voice page says so.
- The voice button stays off until NexAi Cloud has both its address and key.
- A mission title is kept when adding it fails; reopening a finished mission or deleting one asks for a second click.
- A slow update is waited for instead of the app opening and restarting by itself later; the update banner shows progress and remembers "Later".
- The Save button on an image appears once the picture has loaded.
- The "Make shorter" plug-in asks for a shorter text, and no two catalog plug-ins share a name.
- A message that gets no answer goes back into the box, and no longer leaves an empty or doubled chat behind.
- A plug-in command shows in the chat, and in its title, as you typed it; the AI still gets the full instruction.
- An agent whose preferred AI service is not set up uses your other ones.
- The knowledge base matches the words that matter (English and Spanish), anywhere in a long note, and on follow-up questions.
- A wrong GitHub, Notion, Slack or Linear token is refused instead of showing "Connected".
- A browser sign-in can be cancelled.
- The AI can read HTML-only email, large files and file names with spaces or accents, and no longer misses GitHub issues behind pull requests.
- Text fetched by a connector is marked as outside content, so instructions hidden in it are less likely to be followed.
- Sign-in secrets use the system's secure random numbers.
- All saved images are listed, and load as you scroll.
- The storage meter shows the disk that holds the app's data.
- Online voice audio is no longer mistaken for an error message.
- Plug-in names are counted in letters, not bytes, and descriptions are limited to 200 characters.
- Changing an AI service's address to another site removes the key saved for the old one, so it is never sent to the new one. Paste the key for the new address.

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
