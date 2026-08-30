# PS - 26171

### Problem Statement Title
On-device Visual Perception for Light-weight Browser Agents

### Description
Background AI agents are becoming omnipresent in the current era and can play an important role in our digital interactions. If an agentic AI pipeline has access to our visual context, screen states, they can assist users in complex workflows and automate many tasks. Most of the agentic AI pipelines are deployed on server side which limits the type to data that a user can share with it. It would open a new dimension of possibilities, if a local agent is deployed on user machine particularly browser which can eliminate the need to share the sensitive data with the server. Local system generally has fewer resources than server and is unable to host a full-fledged pipeline therefore only the non-sensitive data such as structure of the screen, application fields etc can be sent to server for processing.  <br>  <br>Modern browser APIs (such as WebGPU and WebAssembly) and local inference libraries (like ONNX Runtime Web and Transformers.js) have unlocked the ability to run lightweight machine learning models directly on the client. The aim is to bridge these two environments: leveraging the reasoning power of cloud or server based AI while strictly enforcing data privacy at the client side.  <br>  <br>Description Participants are required to build a privacy-preserving vision agent which runs on browser. This involves implementing a client-side architecture where a local Vision Transformer (ViT) or equivalent computer vision model 'reads' the user's screen and takes decision based on that. If it requires the visual context to be sent to server, it shall sanitize the sensitive/PII data using DOM tags or any other method, before any network request is made. It should dynamically detect and redact sensitive elements. For example, blurring faces, blacking out passwords, and masking PII etc. Only this anonymized, unidentifiable data should be transmitted to the central server which should be aware for this redaction scheme and can process data accordingly. The server will then process the sanitized context and return actionable commands for the browser agent to execute. Participants must balance the trade-offs between inference latency and the accuracy.  

**Expected Solution** 
A successful submission should include a working prototype consisting of client side extension and server that demonstrates the following:  <br>  <br>**Client-side (extension/JS) running in popular browsers (chrome, Firefox) components:**  <br>  <br>• Local Vision Processing: Implementation of a client-side vision model running in the browser (e.g., via WebGPU) that evaluates the current screen state.  <br>• Privacy Preserving Filter: A mechanism for sanitizing sensitive or personal visual data. This can be achieved through local bounding-box redaction, semantic obfuscation, masking etc. This should be clearly demonstrated.  <br>  <br>**Server-side implementation components:**  <br>  <br>• Server Side Integration: The transmission of the anonymized visual context to a centralized LLM/VLM, which successfully interprets the sanitized data and returns the response which may be processed data to be again ingested by local client or an UI action (e.g., 'click the submit button,' 'scroll down') that the local client executes.  <br>• Participants are free to use any offline deployable (open-source/open-weights) model on server side. During SIH they can use cloud hosted version of these. An end-to-end task assisting the user should be demonstrated.  <br>  <br>**Evaluation will be done on the following metrics:**  <br>  <br>Evaluation will be done on the following metrics:

1. Accuracy of visual context from screen – 25%
2. Recall and precision for detection of sensitive/PII data – 20%
3. Precision of redaction – 20%
4. Client side resource utilization – 20%
5. Overall end-to-end latency of the provided task – 15%

### Organization
Indian Space Research Organisation(ISRO)

### Department
Department of Space / Indian Space Research Organisation

### Theme
Smart Automation

### Dataset Link
Any open-source data can be used. Use cases for evaluation will provided during finale

---
# Easy Explanation

## The problem

Imagine you're filling out a long, boring form online — like a government application or a booking site. Some companies are now building "AI assistants" that can look at your screen and help you fill it out automatically, click the right buttons, and finish tasks for you.

Sounds great — but here's the catch: for the AI to help you, it usually needs to send a picture or copy of your screen to a big server somewhere on the internet. And your screen might have your **password, your face on a webcam, your ID number, your personal details** — all of that gets sent along with it, whether it's needed or not. That's a privacy risk. You're trusting a stranger's server with everything on your screen just to get help filling a form.

## What we're building

We're building a smarter, safer version of that assistant — a browser extension (think of it like a small plugin you install in Chrome) that acts like a personal bodyguard for your screen.

Here's how it works, step by step:

1. **It looks at your screen — but locally, on your own computer.** No picture leaves your device yet. All the "seeing" and understanding happens right there on your laptop, not on someone else's server.
    
2. **It automatically blacks out or blurs anything sensitive.** If there's a password field, a photo of a face, or personal information like an ID number on the screen, our system detects it and covers it up — automatically, instantly, before anything is shared.
    
3. **Only the "safe" version gets sent to the cloud.** Once the sensitive stuff is blocked out, _that_ cleaned-up version — not your real screen — gets sent to a powerful AI in the cloud to figure out what to do next (like "click here" or "fill this box").
    
4. **The AI sends back instructions, not your data.** The cloud AI never actually sees your password or your face. It just says "click this button" or "type in this field," and your browser extension carries out that instruction locally.
    

## Why this matters (in plain terms)

It's like having a smart assistant that helps you with paperwork, but who's wearing blackout glasses whenever they walk past anything private — they help you get things done without ever actually seeing your secrets.

This is useful for:

- Regular people who want AI help online without handing over their personal data
- Companies and government offices who want to use AI tools but can't risk leaking sensitive information (banks, defense, government portals — which is exactly why ISRO, a government space agency, put out this specific problem for the hackathon)

## Why it's technically impressive (for the record)

Getting an AI model to actually run _on a regular laptop inside a web browser_ — instead of needing a giant data center — is genuinely hard and cutting-edge. We're using very recent browser technology (things that only became possible in the last couple of years) to make this happen, which is part of why this is a strong, forward-looking project to build.

---
# Uniqueness
This is a great question to prep for — judges (and possibly a knowledgeable panel member) may know these names, so let's ground your answer in reality rather than vague claims.

## The current landscape (so you know what you're up against)

Big players have already built browser AI agents, and most of them work the same basic way: **take a screenshot of your screen, send it to a cloud server, let a big AI model figure out what to click.**

- **Google's Project Mariner** worked exactly this way — it needed continuous access to whatever was visible in the user's active browser tab, meaning it could observe sensitive information during a session, including banking details, private messages, or confidential documents. Notably, Google actually shut down Project Mariner in May 2026, and industry commentary directly ties this to the privacy/cost problem of the screenshot approach: the shift toward API-first and code-level agents reflects a maturing industry understanding that browser agents need to operate within defined scopes and permission boundaries to be trusted with tasks that actually matter.
- **OpenAI Operator/Atlas** and **Perplexity Comet** work similarly — full functionality requires extensive account permissions like screen viewing, email sending, contact access, and calendar management, which enables powerful automation but demands significant data access.
- Even where privacy is claimed as a feature, it's usually a policy promise, not an architectural guarantee — Perplexity Comet says it prioritizes privacy by processing data locally and not using personal information to train its AI models, but that's still a "trust us" claim, not something structurally enforced.

**In short: this is a real, live, unsolved industry problem — even a major Google project got killed partly because of it.** That's a strong point for your pitch, not a weakness — you can literally say "the industry's own flagship product died on this exact problem."

## How you explain your uniqueness (layman version)

> "Every other AI browser assistant works like a nosy assistant who reads over your shoulder and photographs everything on your screen before figuring out how to help you — including your passwords and private messages. In fact, Google's own version of this, called Project Mariner, got shut down this year partly because of exactly that trust problem.
> 
> Ours works differently: it's like having a local assistant standing in front of you who blacks out anything private with a marker **before** taking that photo to send to the smart assistant in the cloud. The cloud AI never sees your face, your password, or your personal data — it only ever sees a "safe" version. So you get the same smart help, but the sensitive stuff physically never leaves your computer."

## The technical uniqueness, stated plainly

1. **Redaction happens before transmission, not after — and it's structural, not a policy promise.** Competitors ask you to trust their servers with raw data. You never send raw data in the first place.
2. **You're processing the actual pixels locally, on the user's own hardware**, using genuinely new browser tech (WebGPU/WebAssembly) rather than routing everything through a data center — which is exactly the compute-cost/latency problem that contributed to Mariner's shutdown, per the architectural bet Mariner made — processing screenshots rather than reading DOM data directly — allowed it to work on any website, but came with the cost of every interaction becoming more compute-intensive, more error-prone, and more privacy-sensitive.
3. **You're not trying to be a general-purpose "do anything" agent** (which is what made Mariner unreliable and expensive) — you can position your project as a **focused, privacy-first assistant for specific sensitive workflows** (forms, government portals, enterprise tools), which plays directly to your problem statement's actual sponsor: ISRO, a government body that would care deeply about exactly this trust gap.

## Suggested comparison slide/talking point

Frame it as a simple 2-column contrast in your PPT:

|Existing Agents (Mariner, Operator, Comet)|Your Solution|
|---|---|
|Screenshot sent to cloud, then filtered/policy-controlled|Redacted **before** it ever leaves the device|
|Privacy = trust in company policy|Privacy = enforced by architecture|
|General-purpose, resource-heavy|Focused, lightweight, on-device|
|Industry track record: Mariner shut down over trust barrier|Directly solves the exact problem that killed a Google product|

That last row is your strongest card — you're not proposing something speculative, you're solving a documented, publicly acknowledged failure point in the field. That's a very compelling story for judges.

