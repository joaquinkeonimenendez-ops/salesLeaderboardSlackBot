**SCOPES:**
I've given the bot channels:read, chat:write, and commands permissions since that's all it needs to function.

**HOSTING:** 
I'm choosing to host on vercel because I want zero upkeep costs for the us/client. Vercel has a very generous free tier that supports serverless functions and cron jobs (which will be important for the weekly and monthly updates)

**CODEBASE:**
Keeping it simple
Commands endpoint at /api/slack/commands
Entrypoint in commands.js and each command has a dedicated script in the commands directory to make things easier to read
Weekly and monthly updates are also triggered by separate cron endpoints that use the CRON_SECRET from env in the authorization bearer header

**DATA STORAGE**: 
I'm choosing to use supabase for storing logged data because its reliable and I want zero upkeep costs for the us/client.

**DATABASE SETUP:**
Run `scripts/schema.sql` in the Supabase SQL editor before deploying the bot. That file creates the tables, indexes, constraints, and `record_sale` function the app expects.

**DATA STRUCTURE:**
I want the database structure to be really straight forward I'm only including a configuration table, sales_data table that stores /sale arguments the user_id who ran the command, and the timestamp the command was run

1. configuration with columns workspace_id leaderboard_channel_id sales_channel_id leaderboard_message_ts_list updates_channel_id
2. sales_data with id workspace_id user_id timestamp product company annual_premium effective_start_date

The live leaderboard is month-to-date and is built directly from `sales_data`, so it resets automatically at the start of each new month in LA time.

Weekly and monthly should be fine since SQL requests will be bound by timestamp, thus select requests will never get super large since we're never downloading the entire table.

workspace_id should be the primary key for the configuration table
id should be the primary key for the sales_data table
\* The reason I had to make it a list is because we're going to be splitting up the leaderboard into multiple different messages because I don't want to hit the message character limit. This is really annoying because it complicates the database structure, but I want this bot to work into the future no matter how large their team gets. 

The combined schema file also includes the `record_sale` SQL function so setup is one step instead of multiple manual SQL runs.

**ENVIRONMENT VARIABLES:** May need to be updated in vercel if slack project/workspace, database, or slack signing secret changes for whatever reason

SLACK_SIGNING_SECRET=secret goes here
SUPABASE_URL=supabase project url goes here
SUPABASE_SECRET_KEY=supabase secret key goes here
SLACK_BOT_TOKEN=slack bot token goes here
CRON_SECRET=your choice allows our cron jobs to hit endpoints but not any third party actors
ADMIN_USER_IDS=slack user IDs of people allowed to use clearsalesdata and the set* commands

**SUPPORTED COMMANDS:**
**/sale** product, company, annual premium  
**/setleaderboard** - Sets the month-to-date leaderboard channel  
**/setsales** - Sets the daily sales channel 
**/setupdates** - Sets the weekly/monthly updates channel
**/clearsalesdata** - resets the sales_data table if you are an authorized user
**/help** - Display a list of supported commands

**/weeklyupdate** - Runs the weeklyupdate. No need to manually run this command, a CRON job should hit the cron version of the endpoint automatically
**/monthlyupdate** - Runs the monthlyupdate. No need to manually run this command, a CRON job should hit the cron version of the endpoint automatically

**NOTES:**
Online it says Kara might be from LA so I'm basing the timezones on LA time (which I conveniently happen to be in). But we could change this later
