// ===============================================================
// src/lib/bankDetails.ts
//
// The one place Spotlight's bank transfer details are kept. Both the
// subscription payment page and the Get Sponsored page read from here,
// so the two can never show different account details.
// ===============================================================

export const BANK_DETAILS = {
  bank: "Sterling Bank Plc",
  accountName: "Spotlight Digital Services Ltd",
  accountNumber: "0140270780",
} as const;
