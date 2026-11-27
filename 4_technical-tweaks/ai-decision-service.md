# AI decision service

AIMAP uses Mapika’s `decider-4b` revision `v2.1` through the TypeSafe-compatible `POST /v1/systemone` endpoint. The deployment setting `AIMAP_DECIDER_URL` gives the complete endpoint URL. The publisher provides a decision server and a llama.cpp-based readout for GGUF weights. [Versioned model card](https://huggingface.co/Mapika/decider-4b/blob/v2.1/README.md) · [GGUF readout](https://huggingface.co/Mapika/decider-4b-GGUF) · [Provider API](https://github.com/Mapika/decider/blob/main/decider/serve.py)

Send the email as `state` and its questions in `questions`, keyed by caller-chosen IDs. A request can carry one or several questions. Match each answer to its request ID. For a true-or-false question, the `noul` answer gives the probability of true. For a `choice` question, the `probabilities` map gives the probability for the option selected in the rule. Compare that probability to the user's percentage as specified in [UC 200](../1_features/uc-200-create-filtering-rule.md#conditions). [System One request and response](https://github.com/ggml-org/llama.cpp/blob/master/tools/server/README.md#post-v1systemone-typesafe-compatible-system-one-api)

Use decoded From, To, Cc, Date and Subject headers and the readable MIME body as the email state. Prefer the plain-text representation of a multipart alternative and convert HTML body parts to text when needed.

## Request timeout

Allow 30 seconds for the complete HTTP exchange, including the response body. `AIMAP_DECIDER_TIMEOUT_MS` can override this deadline with a positive number of milliseconds. [BT 003](../2_backend-tests/bt-003-ai-decision-timeout.md) uses a shorter deadline. A decision request that times out follows the [AI failure flow](../1_features/uc-009-sort-incoming-email.md#the-ai-cannot-answer-a-required-question).

## Endpoint and response size

The configured endpoint must use HTTP or HTTPS and include a host. Reject unsupported endpoint URLs as a configuration error before sending a request.

Limit the complete provider response body to 4 MiB (4,194,304 bytes). A valid body of exactly that size is eligible. A body exceeding the limit is unusable even when it arrives in multiple chunks. Handle it using the [AI failure flow](../1_features/uc-009-sort-incoming-email.md#the-ai-cannot-answer-a-required-question).
