# STORAGE_FAULTS

The storage fault fixture is available for a disposable AIMAP deployment started by the browser runner. Each such deployment has private storage created for the chain and removed at teardown. Existing deployments and storage supplied by the operator cannot use this fixture.

## Reject saving a Stop

The test selects one saved connection by its display name and mailbox endpoint. The fixture rejects the write that would save that connection as stopped. Reads, other writes for the connection and writes for other connections can still proceed. The rejected write leaves the saved connection state intact.

An independent fixture check attempts the matching write and verifies the storage rejection and its reason. The browser case verifies that the submitted Stop receives a fresh failure notice while the fault is armed. The fixture removes the fault at the end of the attempt, including when the browser action or an assertion fails. After removal, later writes proceed normally.
