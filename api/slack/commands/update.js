import {
  createSupabaseAdminClient,
  ephemeralBlocksResponse,
  ephemeralResponse,
  formatCurrency,
  isAdminUser
} from "../commands.js";

function formatEffectiveDate(isoDate) {
  if (!isoDate) {
    return "N/A";
  }

  const [year, month, day] = isoDate.split("-");
  return `${month}/${day}/${year}`;
}

function buildSaleDetailsBlocks(sale, channelId) {
  const effectiveDateDisplay = formatEffectiveDate(sale.effective_start_date);
  const detailsText = [
    `*Sale Details*`,
    `*ID:* \`${sale.id}\``,
    `*Product:* ${sale.product}`,
    `*Company:* ${sale.company}`,
    `*Annual Premium:* ${formatCurrency(sale.annual_premium)}`,
    `*Effective Date:* ${effectiveDateDisplay}`,
    `*Recorded by:* <@${sale.user_id}>`
  ].join("\n");

  const buttonValue = JSON.stringify({
    sale_id: sale.id,
    workspace_id: sale.workspace_id,
    channel_id: channelId
  });

  return [
    {
      type: "section",
      text: {
        type: "mrkdwn",
        text: detailsText
      }
    },
    {
      type: "actions",
      block_id: "update_sale_actions",
      elements: [
        {
          type: "button",
          text: { type: "plain_text", text: "Edit" },
          style: "primary",
          action_id: "edit_sale",
          value: buttonValue
        },
        {
          type: "button",
          text: { type: "plain_text", text: "Delete" },
          style: "danger",
          action_id: "delete_sale",
          value: buttonValue
        }
      ]
    }
  ];
}

export async function handleUpdateCommand(payload) {
  return handleUpdateCommandWithDependencies(payload, {
    supabase: createSupabaseAdminClient()
  });
}

export async function handleUpdateCommandWithDependencies(payload, dependencies) {
  const supabase = dependencies?.supabase ?? createSupabaseAdminClient();

  if (!supabase) {
    return ephemeralResponse("Supabase is not configured. Add SUPABASE_URL and SUPABASE_SECRET_KEY in Vercel.");
  }

  if (!payload.workspaceId || !payload.userId) {
    return ephemeralResponse("Slack request did not include workspace or user information.");
  }

  const saleId = (payload.text ?? "").trim();

  if (!saleId) {
    return ephemeralResponse("Usage: /update <sale_id>\nYou can find the sale ID in the sales channel announcements.");
  }

  const { data: sale, error: lookupError } = await supabase
    .from("sales_data")
    .select("id, workspace_id, user_id, product, company, annual_premium, effective_start_date")
    .eq("id", saleId)
    .eq("workspace_id", payload.workspaceId)
    .maybeSingle();

  if (lookupError) {
    return ephemeralResponse(`Failed to look up sale.\n${lookupError.message}`);
  }

  if (!sale) {
    return ephemeralResponse("Sale not found. Check the sale ID and try again.");
  }

  if (sale.user_id !== payload.userId && !isAdminUser(payload.userId)) {
    return ephemeralResponse("You are not authorized to update this sale. Only the user who recorded it or an admin can update or delete it.");
  }

  const blocks = buildSaleDetailsBlocks(sale, payload.channelId);
  const fallbackText = `Sale ${sale.id}: ${sale.product} | ${sale.company} | ${formatCurrency(sale.annual_premium)}`;

  return ephemeralBlocksResponse(fallbackText, blocks);
}
