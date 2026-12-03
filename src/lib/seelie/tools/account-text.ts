/** How Seelie names marketplace accounts in its tools' answers. */

export const CHANNEL_NAMES: Record<string, string> = { amazon: "Amazon", flipkart: "Flipkart", meesho: "Meesho", jiomart: "JioMart", paribelle: "paribelle.in" };

export interface NamedAccount {
  id: number;
  channel: string;
  label: string;
  active?: boolean;
}

export function channelName(channel: string): string {
  return CHANNEL_NAMES[channel] ?? channel;
}

/** "2 Amazon 'Paribelle — Amazon (production)'". */
export function accountLine(account: NamedAccount): string {
  return `${account.id} ${channelName(account.channel)} '${account.label}'`;
}

function accountList(accounts: NamedAccount[]): string {
  return accounts.map(accountLine).join(", ");
}

/** The error for an accountId that isn't one: the real accounts, and to leave it out. */
export function missingAccountError(accountId: number, accounts: NamedAccount[]): string {
  if (accounts.length === 0) {
    return `No marketplace account ${accountId}: none is connected.`;
  }
  return `No marketplace account ${accountId}. The accounts are: ${accountList(accounts)}. Leave accountId out to use the connected account.`;
}

/** The error when the account named isn't Amazon (or no Amazon account is connected). */
export function notAmazonError(accountId: number | undefined, accounts: NamedAccount[]): string {
  const amazon = accounts.filter((a) => a.channel === "amazon");
  const named = accounts.find((a) => a.id === accountId);
  if (amazon.length === 0) {
    return "No Amazon account is connected.";
  }
  if (named) {
    return `Account ${accountLine(named)} isn't an Amazon account. The Amazon account is ${accountList(amazon)}; leave accountId out to use it.`;
  }
  return `No active Amazon account: ${accountList(amazon)} isn't active.`;
}
