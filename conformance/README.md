# Conformance tests

Not written yet.

They will treat an implementation as a black box: publish messages to RabbitMQ, then check the emails that arrive in the test mail server and the messages that reach the dead-letter queue. An implementation that passes them behaves as [the specification](../spec) says.
