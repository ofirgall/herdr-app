# Spec Delta

## Purpose

Gets a phone from "app installed" to "connected to every machine" with one short code and one confirmation on the computer. The person types no host names, tokens or keys.

## ADDED Requirements

### Requirement: Pairing codes are short, single-use and expire
`herdr-mobile pair` SHALL print a code of 8 characters from an alphabet without look-alike characters (shown as XXXX-XXXX), valid for 10 minutes and for one pairing. The CLI SHALL wait for the phone and print when it arrives.

#### Scenario: Code expires
- **WHEN** a phone sends a code more than 10 minutes after it was printed
- **THEN** the host refuses it as expired and the phone says to run `herdr-mobile pair` again

#### Scenario: Code reused
- **WHEN** a second phone sends a code that already paired a device
- **THEN** the host refuses it

### Requirement: Guessing is rate limited
The pairing endpoint SHALL allow at most 5 wrong codes per 10 minutes in total, after which it SHALL refuse every code until a new `pair` is run.

#### Scenario: Brute force
- **WHEN** a client sends 5 wrong codes
- **THEN** the current code is cancelled and further attempts are refused until the person runs `pair` again

### Requirement: The person confirms the phone's key on the computer
When a valid code arrives with the phone's public key and device name, the waiting `pair` command SHALL show the device name and the key's SHA256 fingerprint. It SHALL pair only after the person answers yes. The phone SHALL show the same fingerprint while it waits.

#### Scenario: Confirm
- **WHEN** the fingerprints on both screens match and the person answers yes
- **THEN** pairing completes and the phone moves on to the next step

#### Scenario: Decline
- **WHEN** the person answers no or presses Ctrl-C
- **THEN** no device is created, no file is changed, and the phone says pairing was declined

### Requirement: Pairing returns a device token and this computer
On confirm, the host SHALL return a new device token, shown only once and stored only as a hash, and a machine list with one entry: this computer, reached at 127.0.0.1:22, with its SSH user. Other machines SHALL NOT be listed: the phone reaches them through this computer's herdr-core.

#### Scenario: Computer with remote machines
- **WHEN** herdr-core lists vps and a machine reached through a `--via` command, and a phone pairs
- **THEN** the phone receives only this computer, and `pair` asks no question about vps or the other machine

#### Scenario: Unreachable machines
- **WHEN** a machine herdr-core lists is down at pairing time
- **THEN** pairing is unaffected

### Requirement: Host keys come pinned from the computer
The host SHALL send the host key fingerprints it finds in the user's `known_hosts` for 127.0.0.1 and localhost. The phone SHALL treat them as pinned, so this computer never asks Trust or Cancel when its key is known.

#### Scenario: Known computer
- **WHEN** a paired phone first connects and this computer's host key is in known_hosts
- **THEN** the phone connects without asking about the host key

#### Scenario: Unknown host key
- **WHEN** no fingerprint for this computer is in known_hosts
- **THEN** the phone asks Trust or Cancel on first connect, as manual Add machine does

### Requirement: The phone's key is authorized on this computer only
After confirm, the host SHALL add the phone's public key line to this computer's `~/.ssh/authorized_keys`, once and without duplicates, and SHALL NOT connect to or change any other machine. Remote machines need nothing, because the phone reaches them through this computer's herdr-core.

#### Scenario: Key added after y/N
- **WHEN** the person answers yes
- **THEN** this computer's `authorized_keys` gains the key line once, the file and its folder keep or get modes 600 and 700, and no `ssh` command is run

### Requirement: Devices can be listed and revoked
`herdr-mobile devices` SHALL list paired devices: name, fingerprint, paired date and last seen. `herdr-mobile revoke <name>` SHALL invalidate the device's token at once, delete its push subscriptions and remove its key line from this computer's `authorized_keys`. It SHALL ask no questions and touch no other machine.

#### Scenario: Revoke a lost phone
- **WHEN** a person revokes "iphone"
- **THEN** the phone's next relay or API request is refused, it gets no more pushes, and its key no longer logs in to this computer or, through it, to any machine

### Requirement: Pairing happens in the installed app
On iOS, the app SHALL detect that it runs in a browser tab instead of the home-screen app. It SHALL then show install steps instead of the pairing form, because the two keep separate storage.

#### Scenario: Opened from the QR in Safari
- **WHEN** a person scans the QR and the app opens in a Safari tab
- **THEN** it shows how to Add to Home Screen and says to pair from the new icon
