# Spec Delta

## Purpose

Lets a person add the machines they run Herdr on and keeps the phone connected to each machine's herdr-core over SSH, using a key that never leaves the phone.

## ADDED Requirements

### Requirement: The phone has its own SSH key
On first use the app SHALL generate an ed25519 key pair on the device. It SHALL keep the private key in browser storage marked non-exportable, and SHALL show the public key in OpenSSH format with a copy button.

#### Scenario: First launch
- **WHEN** the app starts with no key stored
- **THEN** it creates one ed25519 key and the Add machine screen shows its public key line, ending with a comment that names the device

#### Scenario: Key stays on the phone
- **WHEN** the app connects to any machine or relay
- **THEN** it never sends the private key, only signatures made with it

### Requirement: A person adds a machine
The app SHALL let a person add a machine by giving a name, host, user, SSH port (default 22) and the relay to use. It SHALL save the machine only after a test connection succeeds, or when the person chooses to save it anyway.

#### Scenario: Successful add
- **WHEN** a person fills in Add machine and taps Test and save, and the connection and hello check pass
- **THEN** the machine is saved and appears on the Machines screen as connected, with its core version

#### Scenario: Key not yet authorized
- **WHEN** the test fails because the server rejected the phone's key
- **THEN** the app says the key is not in the machine's authorized_keys and offers to copy the public key again

### Requirement: Host keys are pinned on first connect
The app SHALL show the machine's host key fingerprint on the first connection and store it once the person accepts it. Later connections SHALL fail if the host key differs.

#### Scenario: Host key changed
- **WHEN** a saved machine presents a host key that differs from the stored one
- **THEN** the app refuses to connect and shows both fingerprints, and it does not offer a one-tap accept

### Requirement: The app talks to herdr-core through hc connect
Over SSH the app SHALL run herdr-core's `hc connect` in the user's login shell. It SHALL send `hello` with `framed: true`, and then speak the framed protocol: a 9-byte header of a u32 LE channel, a u8 kind and a u32 LE length, with JSON-RPC on channel 0.

#### Scenario: Core missing
- **WHEN** `hc` cannot be found on the machine
- **THEN** the Machines screen shows that herdr-core is not installed there, along with the core's error message if it gave one

### Requirement: The app refuses cores it cannot serve
After `hello` the app SHALL check the core's generation, version and method list, as the desktop does. It SHALL refuse a newer generation, a version older than the oldest supported core, or a core missing a method the app uses.

#### Scenario: Core too old
- **WHEN** the core reports a version older than the oldest supported core
- **THEN** the machine shows "core too old", names the version it needs, and opens no screens that use that core

### Requirement: The app reconnects on its own
When the connection drops, the app SHALL mark the machine as disconnected and try again with backoff. It SHALL also retry right away when the app comes back to the foreground. After reconnecting it SHALL resubscribe and reattach as if starting fresh.

#### Scenario: Phone wakes after sleep
- **WHEN** the app returns to the foreground and its socket closed while it was in the background
- **THEN** it reconnects, and the inbox and any open terminal show current state without the person doing anything

#### Scenario: Machine unreachable
- **WHEN** a connection attempt times out
- **THEN** the machine row shows "unreachable" and a Retry button, and the other machines keep working
