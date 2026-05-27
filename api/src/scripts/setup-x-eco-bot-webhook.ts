import { syncXEcoBotHeliusWebhook } from "../xEcoBot.js";

syncXEcoBotHeliusWebhook()
  .then((result) => {
    console.log(
      `[x-eco-bot] ${result.action} Helius webhook ${result.webhookId ?? "(unknown id)"} accounts=${result.accountCount}`,
    );
  })
  .catch((err) => {
    console.error(err instanceof Error ? err.message : err);
    process.exit(1);
  });
