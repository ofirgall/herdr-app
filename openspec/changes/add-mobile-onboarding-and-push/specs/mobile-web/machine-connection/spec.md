# Spec Delta

## ADDED Requirements

### Requirement: Machines can come from pairing
A paired app SHALL take its machine list from the host service: at pairing, and again when the person pulls to refresh on Machines. The list from pairing is the host computer only. Entries from the host SHALL use the host's same-origin relay and the device token, and SHALL be marked as coming from the host. Machines added by hand SHALL stay unchanged.

#### Scenario: Other machines appear through the computer
- **WHEN** a person adds a machine in Settings → Machines on the desktop and then pulls to refresh on the phone
- **THEN** the new machine appears on the phone as a machine of the host computer's core, with no new entry, key or connection, and no typing

#### Scenario: Manual machine kept
- **WHEN** the phone has a machine added by hand and refreshes from the host
- **THEN** the hand-added machine is still there, unchanged

### Requirement: Host-pinned fingerprints are trusted without asking
For the host computer, the app SHALL accept a host key whose fingerprint is one of those the host sent. A different key SHALL be handled as a changed host key.

#### Scenario: Mismatch with pinned set
- **WHEN** the host computer presents a key whose fingerprint is not in the pinned set
- **THEN** the app refuses to connect and shows the expected and actual fingerprints
