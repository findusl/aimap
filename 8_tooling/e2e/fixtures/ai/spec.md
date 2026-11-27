# AI fixtures

## AI_DECIDER

This external service implements the [decision API](../../../../4_technical-tweaks/ai-decision-service.md). Give each test email a distinguishable marker in its body and arrange a probability of true or a distribution over its named options. The fixture recognizes the marker in the submitted email and the question in its instructions. Tests can observe how often each question arrives and when it first arrives.

For a multiple-choice reply, give the fixture the probabilities before rounding. The distribution must sum to one. The reply identifies the most probable choice and rounds each option's probability and the overall confidence to four decimal places, as the provider does. The individual probabilities in the reply can therefore sum to slightly less or more than one. [Provider reply format](https://github.com/Mapika/decider/blob/main/decider/systemone.py)

For a question that depends on the body or a header, a case can specify the passage in each email that determines the answer. Place that passage only in the field supplying the evidence and keep it separate from the identifying marker. The fixture returns the arranged answer only when the submitted `state` contains the expected passage for that message and question. If the passage is missing or belongs to a different message, the fixture records the mismatch for the case and returns HTTP 422 with the reason.

For a provider that explicitly cannot supply a decision, the fixture rejects the request with HTTP 422 and a reason. For service unavailability it responds with HTTP 503. Tests can observe the reply status for each question.

To simulate a provider returning unusable probabilities, a case can script the exact `noul` or `choice` answer for a question of that type. The fixture sends the answer with HTTP 200 and preserves its values, including an out-of-range probability or a malformed choice distribution. Normal scripted decisions still validate their inputs and format the response as usual.

For concurrent mailbox events, the provider can hold the next reply after it receives the question for an identified message. Tests can observe whether the reply is pending. Keep the reply on hold across states that name the pending decision. After the other mail client's change, release the reply if the request is still open. A client disconnect clears a pending reply.

## AI_HTTP_REPLY_PEER

The backend tests can start a loopback HTTP peer for one decision exchange and a later successful control. The peer records the submitted email state. For the first complete request, it can send a configured HTTP status and body or close the connection without a response. Later requests receive a valid positive answer to each requested true-or-false question. This peer allows tests to distinguish provider refusal and invalid reply data from a transport failure.
