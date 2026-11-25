# AI decision service

AIMAP uses Mapika’s `decider-4b` revision `v2.1` through the TypeSafe-compatible `POST /v1/systemone` endpoint. The deployment setting `AIMAP_DECIDER_URL` gives the complete endpoint URL. The publisher provides a decision server and a llama.cpp-based readout for GGUF weights. [Versioned model card](https://huggingface.co/Mapika/decider-4b/blob/v2.1/README.md) · [GGUF readout](https://huggingface.co/Mapika/decider-4b-GGUF) · [Provider API](https://github.com/Mapika/decider/blob/main/decider/serve.py)

Send the email as `state` and its questions in `questions`, keyed by caller-chosen IDs. A request can carry one or several questions. Match each answer to its request ID. For a true-or-false question, the `noul` answer gives the probability of true. For a `choice` question, the `probabilities` map gives the probability for the option selected in the rule. Compare that probability to the user's percentage as specified in [UC 200](../1_features/uc-200-create-filtering-rule.md#conditions). [System One request and response](https://github.com/ggml-org/llama.cpp/blob/master/tools/server/README.md#post-v1systemone-typesafe-compatible-system-one-api)

## Request timeout

A decision request that times out follows the [AI failure flow](../1_features/uc-009-sort-incoming-email.md#the-ai-cannot-answer-a-required-question). The timeout duration and how to test expiry without waiting out the production interval are still open.
