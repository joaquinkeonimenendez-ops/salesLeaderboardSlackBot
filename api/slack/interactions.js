import { waitUntil } from "@vercel/functions";
import {
  callSlackApi,
  createSupabaseAdminClient,
  formatCurrency,
  isAdminUser,
  postSlackMessage,
  syncLeaderboardAfterSaleChange,
  verifySlackRequest
} from "./commands.js";

export function GET() {
  return new Response("Method Not Allowed", {
    status: 405,
    headers: { Allow: "POST" }
  });
}

function errorResponse(status, text) {
  return new Response(text, { status });
}

function formatEffectiveDateForDisplay(isoDate) {
  if (!isoDate) {
    return "";
  }

  const [year, month, day] = isoDate.split("-");
  return `${month}/${day}/${year}`;
}

function parseEffectiveDateInput(raw) {
  if (!raw || raw.trim() === "") {
    return { effectiveStartDate: null };
  }

  const datePattern = /^(\d{1,2})\/(\d{1,2})\/(\d{4})$/;
  const match = raw.trim().match(datePattern);

  if (!match) {
    return { error: "Effective start date must be in MM/DD/YYYY format." };
  }

  const [, month, day, year] = match.map(Number);
  const date = new Date(year, month - 1, day);

  if (date.getFullYear() !== year || date.getMonth() !== month - 1 || date.getDate() !== day) {
    return { error: "Effective start date is not a valid date." };
  }

  return {
    effectiveStartDate: `${year}-${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}`
  };
}

function parsePremiumInput(raw) {
  const normalized = (raw ?? "").replace(/[$,\s]/g, "");
  const amount = Number(normalized);

  if (!Number.isFinite(amount)) {
    return { error: "Annual premium must be a number." };
  }

  if (amount <= 0) {
    return { error: "Annual premium must be greater than zero." };
  }

  return { annualPremium: amount };
}

function buildEditModal(sale, metadata) {
  return {
    type: "modal",
    callback_id: "edit_sale_modal",
    title: { type: "plain_text", text: "Edit Sale" },
    submit: { type: "plain_text", text: "Save" },
    close: { type: "plain_text", text: "Cancel" },
    private_metadata: JSON.stringify(metadata),
    blocks: [
      {
        type: "input",
        block_id: "product_block",
        label: { type: "plain_text", text: "Product" },
        element: {
          type: "plain_text_input",
          action_id: "product_input",
          initial_value: sale.product
        }
      },
      {
        type: "input",
        block_id: "company_block",
        label: { type: "plain_text", text: "Company" },
        element: {
          type: "plain_text_input",
          action_id: "company_input",
          initial_value: sale.company
        }
      },
      {
        type: "input",
        block_id: "premium_block",
        label: { type: "plain_text", text: "Annual Premium" },
        element: {
          type: "plain_text_input",
          action_id: "premium_input",
          initial_value: String(sale.annual_premium)
        }
      },
      {
        type: "input",
        block_id: "date_block",
        label: { type: "plain_text", text: "Effective Start Date (MM/DD/YYYY)" },
        optional: true,
        element: {
          type: "plain_text_input",
          action_id: "date_input",
          initial_value: formatEffectiveDateForDisplay(sale.effective_start_date)
        }
      }
    ]
  };
}

function buildDeleteModal(sale, metadata) {
  const detailsText = [
    "Are you sure you want to delete this sale?\n",
    `*Product:* ${sale.product}`,
    `*Company:* ${sale.company}`,
    `*Annual Premium:* ${formatCurrency(sale.annual_premium)}`,
    "",
    "_This action cannot be undone._"
  ].join("\n");

  return {
    type: "modal",
    callback_id: "delete_sale_modal",
    title: { type: "plain_text", text: "Delete Sale" },
    submit: { type: "plain_text", text: "Yes, Delete" },
    close: { type: "plain_text", text: "Cancel" },
    private_metadata: JSON.stringify(metadata),
    blocks: [
      {
        type: "section",
        text: {
          type: "mrkdwn",
          text: detailsText
        }
      }
    ]
  };
}

async function getSalesChannelId(supabase, workspaceId) {
  const { data } = await supabase
    .from("config")
    .select("sales_channel_id")
    .eq("workspace_id", workspaceId)
    .maybeSingle();

  return data?.sales_channel_id ?? null;
}

async function lookupSale(supabase, saleId, workspaceId) {
  const { data, error } = await supabase
    .from("sales_data")
    .select("id, workspace_id, user_id, product, company, annual_premium, effective_start_date")
    .eq("id", saleId)
    .eq("workspace_id", workspaceId)
    .maybeSingle();

  return { sale: data, error };
}

async function handleBlockAction(interactionPayload, supabase) {
  const action = interactionPayload.actions?.[0];

  if (!action) {
    return new Response("", { status: 200 });
  }

  const actionId = action.action_id;
  const triggerId = interactionPayload.trigger_id;
  const userId = interactionPayload.user?.id;

  let parsed;

  try {
    parsed = JSON.parse(action.value);
  } catch {
    return new Response("", { status: 200 });
  }

  const { sale_id: saleId, workspace_id: workspaceId, channel_id: channelId } = parsed;

  if (!saleId || !workspaceId || !triggerId) {
    return new Response("", { status: 200 });
  }

  const { sale, error: lookupError } = await lookupSale(supabase, saleId, workspaceId);

  if (lookupError) {
    waitUntil(callSlackApi("chat.postEphemeral", {
      channel: channelId,
      user: userId,
      text: `Failed to look up sale.\n${lookupError.message}`
    }));
    return new Response("", { status: 200 });
  }

  if (!sale) {
    waitUntil(callSlackApi("chat.postEphemeral", {
      channel: channelId,
      user: userId,
      text: "Sale not found. It may have already been deleted."
    }));
    return new Response("", { status: 200 });
  }

  if (sale.user_id !== userId && !isAdminUser(userId)) {
    waitUntil(callSlackApi("chat.postEphemeral", {
      channel: channelId,
      user: userId,
      text: "You are not authorized to edit this sale. Only the user who recorded it or an admin can edit or delete it."
    }));
    return new Response("", { status: 200 });
  }

  const metadata = {
    sale_id: saleId,
    workspace_id: workspaceId,
    channel_id: channelId,
    user_id: userId
  };

  let view;

  if (actionId === "edit_sale") {
    view = buildEditModal(sale, metadata);
  } else if (actionId === "delete_sale") {
    view = buildDeleteModal(sale, metadata);
  } else {
    return new Response("", { status: 200 });
  }

  const result = await callSlackApi("views.open", {
    trigger_id: triggerId,
    view
  });

  if (result.error) {
    waitUntil(callSlackApi("chat.postEphemeral", {
      channel: channelId,
      user: userId,
      text: `Failed to open the edit form.\n${result.error}`
    }));
  }

  return new Response("", { status: 200 });
}

async function handleEditSubmission(interactionPayload, supabase) {
  let metadata;

  try {
    metadata = JSON.parse(interactionPayload.view.private_metadata);
  } catch {
    return new Response("", { status: 200 });
  }

  const { sale_id: saleId, workspace_id: workspaceId, channel_id: channelId, user_id: originalUserId } = metadata;
  const submittingUserId = interactionPayload.user?.id;

  if (submittingUserId !== originalUserId && !isAdminUser(submittingUserId)) {
    return Response.json({
      response_action: "errors",
      errors: {
        product_block: "You are not authorized to edit this sale."
      }
    });
  }

  const values = interactionPayload.view.state?.values;
  const productRaw = values?.product_block?.product_input?.value?.trim();
  const companyRaw = values?.company_block?.company_input?.value?.trim();
  const premiumRaw = values?.premium_block?.premium_input?.value;
  const dateRaw = values?.date_block?.date_input?.value;

  const errors = {};

  if (!productRaw) {
    errors.product_block = "Product is required.";
  }

  if (!companyRaw) {
    errors.company_block = "Company is required.";
  }

  const premiumResult = parsePremiumInput(premiumRaw);

  if (premiumResult.error) {
    errors.premium_block = premiumResult.error;
  }

  const dateResult = parseEffectiveDateInput(dateRaw);

  if (dateResult.error) {
    errors.date_block = dateResult.error;
  }

  if (Object.keys(errors).length > 0) {
    return Response.json({
      response_action: "errors",
      errors
    });
  }

  const { error: updateError } = await supabase
    .from("sales_data")
    .update({
      product: productRaw,
      company: companyRaw,
      annual_premium: premiumResult.annualPremium,
      effective_start_date: dateResult.effectiveStartDate
    })
    .eq("id", saleId)
    .eq("workspace_id", workspaceId);

  if (updateError) {
    return Response.json({
      response_action: "errors",
      errors: {
        product_block: `Failed to save changes. ${updateError.message}`
      }
    });
  }

  waitUntil(
    (async () => {
      try {
        const salesChannelId = await getSalesChannelId(supabase, workspaceId);
        if (salesChannelId) {
          const effectiveLine = dateResult.effectiveStartDate ? ` | Effective: ${dateResult.effectiveStartDate}` : "";
          await postSlackMessage(salesChannelId, `EDITED | <@${submittingUserId}> edited sale ${saleId}. Product: ${productRaw} | Company: ${companyRaw} | Premium: ${formatCurrency(premiumResult.annualPremium)}${effectiveLine}`);
        }
        await syncLeaderboardAfterSaleChange(supabase, workspaceId);
      } catch (error) {
        console.error(`Post-edit background task failed: ${error instanceof Error ? error.message : error}`);
      }
    })()
  );

  return new Response("", { status: 200 });
}

async function handleDeleteSubmission(interactionPayload, supabase) {
  let metadata;

  try {
    metadata = JSON.parse(interactionPayload.view.private_metadata);
  } catch {
    return new Response("", { status: 200 });
  }

  const { sale_id: saleId, workspace_id: workspaceId, channel_id: channelId, user_id: originalUserId } = metadata;
  const submittingUserId = interactionPayload.user?.id;

  if (submittingUserId !== originalUserId && !isAdminUser(submittingUserId)) {
    return Response.json({
      response_action: "errors",
      errors: {
        [interactionPayload.view.blocks?.[0]?.block_id ?? "error"]: "You are not authorized to delete this sale."
      }
    });
  }

  const { error: deleteError } = await supabase
    .from("sales_data")
    .delete()
    .eq("id", saleId)
    .eq("workspace_id", workspaceId);

  if (deleteError) {
    return Response.json({
      response_action: "errors",
      errors: {
        // Slack requires at least one block_id key — use the only block in the delete modal
        [interactionPayload.view.blocks?.[0]?.block_id ?? "error"]: `Failed to delete sale. ${deleteError.message}`
      }
    });
  }

  waitUntil(
    (async () => {
      try {
        const salesChannelId = await getSalesChannelId(supabase, workspaceId);
        if (salesChannelId) {
          await postSlackMessage(salesChannelId, `DELETED | <@${submittingUserId}> deleted sale ${saleId}.`);
        }
        await syncLeaderboardAfterSaleChange(supabase, workspaceId);
      } catch (error) {
        console.error(`Post-delete background task failed: ${error instanceof Error ? error.message : error}`);
      }
    })()
  );

  return new Response("", { status: 200 });
}

async function handleViewSubmission(interactionPayload, supabase) {
  const callbackId = interactionPayload.view?.callback_id;

  if (callbackId === "edit_sale_modal") {
    return handleEditSubmission(interactionPayload, supabase);
  }

  if (callbackId === "delete_sale_modal") {
    return handleDeleteSubmission(interactionPayload, supabase);
  }

  return new Response("", { status: 200 });
}

export async function POST(request) {
  const verification = await verifySlackRequest(request);

  if (verification.errorResponse) {
    return verification.errorResponse;
  }

  const formData = new URLSearchParams(verification.rawBody);
  const payloadJson = formData.get("payload");

  if (!payloadJson) {
    return errorResponse(400, "Bad request");
  }

  let interactionPayload;

  try {
    interactionPayload = JSON.parse(payloadJson);
  } catch {
    return errorResponse(400, "Bad request");
  }

  const supabase = createSupabaseAdminClient();

  if (!supabase) {
    return new Response("", { status: 200 });
  }

  const type = interactionPayload.type;

  if (type === "block_actions") {
    return handleBlockAction(interactionPayload, supabase);
  }

  if (type === "view_submission") {
    return handleViewSubmission(interactionPayload, supabase);
  }

  return new Response("", { status: 200 });
}
