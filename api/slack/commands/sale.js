import {
  buildAllTimeLeaderboardParts,
  createSupabaseAdminClient,
  deleteSlackMessage,
  formatCurrency,
  ephemeralResponse,
  normalizeLeaderboardMessageTsList,
  parseSaleCommandText,
  postSlackMessage,
  updateSlackMessage,
  upsertWorkspaceConfig
} from "../commands.js";

export async function handleSaleCommand(payload) {
  const supabase = createSupabaseAdminClient();

  if (!supabase) {
    return ephemeralResponse("Supabase is not configured. Add SUPABASE_URL and SUPABASE_SECRET_KEY in Vercel.");
  }

  if (!payload.workspaceId || !payload.userId) {
    return ephemeralResponse("Slack request did not include workspace or user information.");
  }

  const parsedSale = parseSaleCommandText(payload.text);

  if (parsedSale.error) {
    return ephemeralResponse(parsedSale.error);
  }

  const { data: configRow, error: configError } = await supabase
    .from("config")
    .select("leaderboard_channel_id, leaderboard_message_ts_list, sales_channel_id, updates_channel_id")
    .eq("workspace_id", payload.workspaceId)
    .maybeSingle();

  if (configError) {
    return ephemeralResponse(`Failed to load workspace config.\n${configError.message}`);
  }

  const { data: saleRow, error: saleInsertError } = await supabase
    .from("sales_data")
    .insert({
      workspace_id: payload.workspaceId,
      user_id: payload.userId,
      product: parsedSale.product,
      company: parsedSale.company,
      annual_premium: parsedSale.annualPremium
    })
    .select("id")
    .single();

  if (saleInsertError) {
    return ephemeralResponse(`Failed to record sale.\n${saleInsertError.message}`);
  }

  const responseLines = [`Sale recorded with id ${saleRow.id}.`];
  const salesChannelId = configRow?.sales_channel_id;
  const leaderboardChannelId = configRow?.leaderboard_channel_id;
  const leaderboardMessageTsList = normalizeLeaderboardMessageTsList(configRow);
  const updatesChannelId = configRow?.updates_channel_id;

  const { data: existingLeaderboardRow, error: leaderboardFetchError } = await supabase
    .from("leaderboard_all_time")
    .select("total_annual_premium, sale_count")
    .eq("workspace_id", payload.workspaceId)
    .eq("user_id", payload.userId)
    .maybeSingle();

  if (leaderboardFetchError) {
    responseLines.push(`Failed to update leaderboard totals.\n${leaderboardFetchError.message}`);
  } else {
    const nextTotalAnnualPremium =
      Number(existingLeaderboardRow?.total_annual_premium ?? 0) + parsedSale.annualPremium;
    const nextSaleCount = Number(existingLeaderboardRow?.sale_count ?? 0) + 1;

    const { error: leaderboardUpsertError } = await supabase
      .from("leaderboard_all_time")
      .upsert(
        {
          workspace_id: payload.workspaceId,
          user_id: payload.userId,
          total_annual_premium: nextTotalAnnualPremium,
          sale_count: nextSaleCount,
          updated_at: new Date().toISOString()
        },
        {
          onConflict: "workspace_id,user_id"
        }
      );

    if (leaderboardUpsertError) {
      responseLines.push(`Failed to update leaderboard totals.\n${leaderboardUpsertError.message}`);
    }
  }

  if (!salesChannelId) {
    responseLines.push("Sales channel not set");
  } else {
    const announcement = `SALE! | <@${payload.userId}> | ${parsedSale.product} | ${parsedSale.company} | ${formatCurrency(parsedSale.annualPremium)}\nID: ${saleRow.id}`;
    const { error: slackPostError } = await postSlackMessage(salesChannelId, announcement);

    if (slackPostError) {
      responseLines.push(`Failed to post sale announcement.\n${slackPostError}`);
    }
  }

  if (!leaderboardChannelId) {
    responseLines.push("Leaderboard channel not set");
  } else if (leaderboardMessageTsList.length === 0) {
    responseLines.push("Leaderboard message not set");
  } else {
    const leaderboard = await buildAllTimeLeaderboardParts(supabase, payload.workspaceId);

    if (leaderboard.error) {
      responseLines.push(`Failed to build leaderboard message.\n${leaderboard.error}`);
    } else {
      const nextMessageTsList = [...leaderboardMessageTsList];
      const sharedCount = Math.min(nextMessageTsList.length, leaderboard.parts.length);
      let leaderboardMessageFlowFailed = false;

      for (let index = 0; index < sharedCount; index += 1) {
        const { error: leaderboardUpdateError } = await updateSlackMessage(
          leaderboardChannelId,
          nextMessageTsList[index],
          leaderboard.parts[index]
        );

        if (leaderboardUpdateError) {
          responseLines.push(`Failed to refresh leaderboard message.\n${leaderboardUpdateError}`);
          leaderboardMessageFlowFailed = true;
          break;
        }
      }

      if (!leaderboardMessageFlowFailed && leaderboard.parts.length > nextMessageTsList.length) {
        for (let index = nextMessageTsList.length; index < leaderboard.parts.length; index += 1) {
          const { error: postError, ts } = await postSlackMessage(leaderboardChannelId, leaderboard.parts[index]);

          if (postError) {
            responseLines.push(`Failed to create additional leaderboard message.\n${postError}`);
            leaderboardMessageFlowFailed = true;
            break;
          }

          nextMessageTsList.push(ts);
        }
      } else if (!leaderboardMessageFlowFailed && leaderboard.parts.length < nextMessageTsList.length) {
        const extraMessageTsList = nextMessageTsList.slice(leaderboard.parts.length);

        for (const extraTs of extraMessageTsList) {
          const { error: deleteError } = await deleteSlackMessage(leaderboardChannelId, extraTs);

          if (deleteError) {
            responseLines.push(`Failed to remove extra leaderboard message.\n${deleteError}`);
            leaderboardMessageFlowFailed = true;
            break;
          }
        }

        nextMessageTsList.length = leaderboard.parts.length;
      }

      if (!leaderboardMessageFlowFailed) {
        const { error: configUpdateError } = await upsertWorkspaceConfig(supabase, payload.workspaceId, {
          leaderboard_channel_id: leaderboardChannelId,
          leaderboard_message_ts_list: nextMessageTsList
        });

        if (configUpdateError) {
          responseLines.push(`Failed to save leaderboard message list.\n${configUpdateError.message}`);
        }
      }
    }
  }

  if (!updatesChannelId) {
    responseLines.push("Updates channel not set");
  }

  return ephemeralResponse(responseLines.join("\n"));
}

