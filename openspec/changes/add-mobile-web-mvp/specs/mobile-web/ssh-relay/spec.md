# Spec Delta

## Purpose

Lets a browser, which cannot open raw TCP connections, reach a machine's SSH port. The relay never holds keys and never sees decrypted traffic.

## ADDED Requirements

### Requirement: Relay forwards bytes between one WebSocket and one SSH port
The relay SHALL open one TCP connection to the requested host and port for each WebSocket connection. It SHALL copy binary messages to the TCP socket and TCP bytes back as binary messages, unchanged. It SHALL close either side when the other closes.

#### Scenario: Bytes pass through unchanged
- **WHEN** a client connects to the relay for an allowed target and sends binary messages
- **THEN** the target receives exactly those bytes in order, and the client receives the target's bytes in order

#### Scenario: Target closes
- **WHEN** the TCP connection to the target closes or fails
- **THEN** the relay closes the WebSocket with a close reason that names the failure (refused, timed out, closed)

### Requirement: Relay only reaches allowed targets
The relay SHALL only connect to a host and port pair on its configured allow list. It SHALL reject every other target before opening any TCP connection.

#### Scenario: Target not allowed
- **WHEN** a client asks for a host or port that is not on the allow list
- **THEN** the relay refuses the WebSocket and opens no TCP connection

### Requirement: Relay requires a shared token
The relay SHALL require a token configured by its operator on every connection, and SHALL refuse connections that lack it or carry a wrong one.

#### Scenario: Missing or wrong token
- **WHEN** a client connects without the token or with a wrong token
- **THEN** the relay refuses the connection with an authorization error and opens no TCP connection

### Requirement: Relay does not log traffic
The relay SHALL NOT log, store or inspect the forwarded bytes. It MAY log connection metadata: time, target, byte counts and close reason.

#### Scenario: Logs carry metadata only
- **WHEN** a session ends
- **THEN** the relay's log holds at most the target, duration, byte counts and close reason, and no forwarded bytes
