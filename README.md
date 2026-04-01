# Minimal Slack Bot

This bot uses a single Vercel serverless function for Slack.

## Setup

1. Install dependencies with `npm install`.
2. Run locally with `npx vercel dev`.
3. Deploy with `vercel`.

## Slack configuration

Create a slash command in your Slack app:

- Command: `/hello`
- Request URL: `https://your-vercel-domain/api/slack/commands`

When Slack sends `/hello`, the function responds with `Hello World!`.
