# Spec Delta

## Purpose

Lets a person see a live terminal on a machine and type into it from a phone. That is enough to answer an agent's question or steer it.

## ADDED Requirements

### Requirement: Opening a terminal attaches to it live
Opening a terminal SHALL attach to it with the size that fits the screen and up to 2000 lines of history. The app SHALL draw the stream as a VT terminal that supports 256 colors and truecolor.

#### Scenario: Open an agent
- **WHEN** a person taps an agent in the inbox
- **THEN** the Terminal screen shows its current screen and recent history, and keeps updating as the program writes

### Requirement: Flow control keeps the stream moving
The app SHALL grant credit for every byte it has drawn, so the core keeps sending. It SHALL detach (CLOSE) when the screen closes or the app goes to the background.

#### Scenario: Long output
- **WHEN** a program writes far more than the first credit grant
- **THEN** output keeps arriving without stalling

#### Scenario: Leave the screen
- **WHEN** a person goes back to the inbox
- **THEN** the app detaches from that terminal and the program keeps running

### Requirement: Typing reaches the program
Text from the phone keyboard SHALL be sent as terminal input. Replies the terminal engine makes by itself SHALL be sent as automatic input when the core supports it, and as plain input otherwise.

#### Scenario: Type a reply
- **WHEN** a person types "yes" and Return
- **THEN** the program receives "yes\r"

### Requirement: An extra key bar provides keys phones lack
Above the keyboard the app SHALL show Esc, Tab, a sticky Ctrl, the four arrows and Ctrl-C. A sticky Ctrl SHALL apply to the next key typed.

#### Scenario: Ctrl then a letter
- **WHEN** a person taps Ctrl and then types "d"
- **THEN** the program receives byte 0x04, and Ctrl turns off

### Requirement: Quick replies answer common prompts in one tap
When the agent is in Needs you, the app SHALL show quick-reply buttons "y", "n" and "continue". Each one SHALL send its text followed by Return.

#### Scenario: Answer yes
- **WHEN** an agent is blocked and a person taps "y"
- **THEN** the program receives "y\r"

### Requirement: The phone resizes only while it is in front
While the Terminal screen is in the foreground, the app SHALL send its own size, and send it again when the screen rotates or the keyboard opens or closes. The app SHALL NOT resize a terminal it is not showing.

#### Scenario: Rotate the phone
- **WHEN** a person rotates the phone while viewing a terminal
- **THEN** the app sends the new columns and rows and the program redraws to fit

#### Scenario: Desktop takes the size back
- **WHEN** the phone resized a terminal and the person then clicks it on the desktop
- **THEN** the desktop's size applies; the phone does not fight it unless it comes back to the foreground

### Requirement: Closed terminals say why
When the core closes a terminal's stream, the app SHALL show that the program ended, with its exit code or signal when the core gives one, and stop accepting input.

#### Scenario: Program exits
- **WHEN** the program exits with code 1
- **THEN** the Terminal screen shows "exited with code 1" and the keyboard bar is disabled
