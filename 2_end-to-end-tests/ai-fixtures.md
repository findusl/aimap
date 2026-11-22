# AI fixtures

## AI_DECIDER

This external model service supplies repeatable decisions for identified messages and questions. Before delivering a test message, arrange the specified answer to each question about it. The provider supports true or false, a confidence for each named option, an explicit inability to answer, and service unavailability.

For concurrent mailbox events, the provider can hold a reply after it receives the question for an identified message. Keep the reply on hold across states that name the pending decision. After the other mail client's change, release the reply if the request is still open. Clear the hold before testing another arrival.
