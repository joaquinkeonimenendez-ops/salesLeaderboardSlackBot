# Minimal Slack Bot

This bot uses a single Vercel serverless function for Slack.

## Setup

1. Install dependencies with `npm install`.
2. Set `SLACK_SIGNING_SECRET` in Vercel project environment variables.
3. Run locally with `npx vercel dev`.
4. Deploy with `vercel`.

## Slack configuration

Create a slash command in your Slack app:

- Command: `/hello`
- Request URL: `https://your-vercel-domain/api/slack/commands`

When Slack sends `/hello`, the function responds with `Hello World!`.

## Security

This endpoint verifies Slack request signatures using `SLACK_SIGNING_SECRET`.
