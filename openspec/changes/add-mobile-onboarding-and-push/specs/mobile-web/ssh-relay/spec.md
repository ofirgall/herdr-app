# Spec Delta

## ADDED Requirements

### Requirement: In host mode the relay accepts paired device tokens
When run inside the host service, the relay SHALL accept a connection only with a token belonging to a paired, unrevoked device, compared by hash. The standalone relay SHALL keep its single shared token.

#### Scenario: Revoked device
- **WHEN** a revoked device's token is offered
- **THEN** the relay refuses with 401 and opens no TCP connection

### Requirement: In host mode the allow list is only the computer's sshd
Inside the host service, the relay SHALL allow exactly 127.0.0.1:22 and nothing else. Other machines are reached through the host computer's herdr-core, not by the relay.

#### Scenario: Other target refused
- **WHEN** a paired device asks the relay for any host and port other than 127.0.0.1:22
- **THEN** the relay refuses it and opens no TCP connection
