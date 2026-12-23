/*
  Google Sheets as a service account. The key is the whole JSON file Google
  hands out, stored as one secret; only two of its fields are read. Signing is
  RS256 through WebCrypto, so this needs no Google library.
*/

import { fetchWithin } from "~/lib/fetch-within";

const TOKEN_URL = "https://oauth2.googleapis.com/token";
const SCOPE = "https://www.googleapis.com/auth/spreadsheets";
const API = "https://sheets.googleapis.com/v4/spreadsheets";

type ServiceAccount = { client_email: string; private_key: string };

/** a cell as the API returns it with the default render: always a string */
export type Rows = string[][];

/** a write that went out and got no proper answer: the tab may hold it or not */
export class Unanswered extends Error {}

export class Sheets {
  private token?: Token;
  private readonly key: ServiceAccount;

  constructor(
    keyJson: string,
    private readonly spreadsheetId: string,
  ) {
    this.key = parseKey(keyJson);
  }

  /** each tab's title */
  async tabs(): Promise<string[]> {
    const body = (await this.call(
      `${API}/${this.spreadsheetId}?fields=sheets.properties.title`,
    )) as { sheets?: { properties: { title: string } }[] };

    /* a spreadsheet always has a tab, so none is a bad answer, not a fact */
    if (!body.sheets?.length)
      throw new Error("google sheets answered without the list of tabs");
    return body.sheets.map((sheet) => sheet.properties.title);
  }

  /**
   * every row of each named tab, keyed by title. A tab that does not exist is
   * absent from the result, not an empty list: those are different answers
   */
  async read(titles: string[]): Promise<Map<string, Rows>> {
    if (titles.length === 0) return new Map();

    /* every tab usually exists, so ask for them all in one call; Google
       refuses the whole batch with a 400 if one is missing, and only then is
       the list of tabs worth a second call */
    const first = await this.request(this.batchGet(titles));
    if (first.ok) return this.found(titles, await first.json());
    if (first.status !== 400) throw await refusal(first);

    const existing = new Set(await this.tabs());
    const present = titles.filter((title) => existing.has(title));
    if (present.length === 0) return new Map();
    return this.found(present, await this.call(this.batchGet(present)));
  }

  private batchGet(titles: string[]) {
    const params = new URLSearchParams();
    for (const title of titles) params.append("ranges", quote(title));
    return `${API}/${this.spreadsheetId}/values:batchGet?${params}`;
  }

  private found(titles: string[], body: unknown): Map<string, Rows> {
    const ranges = (
      body as { valueRanges?: { range?: string; values?: Rows }[] }
    ).valueRanges;
    /* read as empty tabs, the next save would write that emptiness back. An
       empty tab has no `values`, but every answer names the range it is for */
    if (
      ranges?.length !== titles.length ||
      ranges.some((each) => typeof each.range !== "string")
    )
      throw new Error("google sheets answered without the tabs asked for");
    return new Map(
      titles.map((title, index) => [title, ranges[index]?.values ?? []]),
    );
  }

  async addTab(title: string): Promise<void> {
    await this.call(`${API}/${this.spreadsheetId}:batchUpdate`, {
      requests: [
        {
          addSheet: {
            properties: { title, gridProperties: { frozenRowCount: 1 } },
          },
        },
      ],
    });
  }

  /**
   * Makes the tab hold exactly `rows` in one call, so nobody reads it half
   * written and no second call lands late on someone else's save. `old` is
   * the tab as it was read: whatever `rows` leaves of it is blanked with
   * empty strings, which clear a cell, where a cell left out is skipped
   * (developers.google.com/workspace/sheets/api/guides/values, 2026-12-23).
   *
   * The range is the tab's first cell because "if it specifies a single cell,
   * the input data starts at that coordinate and can extend any number of
   * rows or columns", while data for a range of several, which a tab's bare
   * name is, "must be within that range": refused once the tab is full.
   */
  async replace(title: string, rows: Rows, old: Rows): Promise<void> {
    const height = Math.max(rows.length, old.length);
    const width = widest([...rows, ...old]);
    const values = Array.from({ length: height }, (_, row) =>
      Array.from({ length: width }, (_, column) => rows[row]?.[column] ?? ""),
    );
    const range = `${quote(title)}!A1`;

    const response = await this.request(
      `${API}/${this.spreadsheetId}/values/${encodeURIComponent(range)}?valueInputOption=RAW`,
      { range, majorDimension: "ROWS", values },
      "PUT",
    ).catch((error: unknown) => {
      throw new Unanswered(
        `google sheets did not answer: ${error instanceof Error ? error.message : String(error)}`,
      );
    });
    if (response.ok) return void (await response.body?.cancel());
    const { message } = await refusal(response);
    throw response.status >= 500 ? new Unanswered(message) : new Error(message);
  }

  private async request(url: string, body?: unknown, method?: string) {
    return fetchWithin(url, {
      method: method ?? (body === undefined ? "GET" : "POST"),
      headers: {
        authorization: `Bearer ${await this.accessToken()}`,
        ...(body === undefined ? {} : { "content-type": "application/json" }),
      },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
  }

  private async call(url: string, body?: unknown, method?: string) {
    const response = await this.request(url, body, method);
    if (!response.ok) throw await refusal(response);
    return response.json();
  }

  private async accessToken(): Promise<string> {
    if (this.token && this.token.expires > Date.now() + 60_000)
      return this.token.value;

    this.token = (await sharedToken.read(this.key)) ?? (await this.signIn());
    return this.token.value;
  }

  /* the RS256 signature is most of what reading the Sheet costs in CPU, so a
     token is signed for once and shared (see `sharedToken`) */
  private async signIn(): Promise<Token> {
    const now = Math.floor(Date.now() / 1000);
    const assertion = await signJwt(this.key, {
      iss: this.key.client_email,
      scope: SCOPE,
      aud: TOKEN_URL,
      iat: now,
      exp: now + 3600,
    });

    const response = await fetchWithin(TOKEN_URL, {
      method: "POST",
      headers: { "content-type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({
        grant_type: "urn:ietf:params:oauth:grant-type:jwt-bearer",
        assertion,
      }),
    });
    if (!response.ok)
      throw new Error(
        `google refused the service account key (${response.status})`,
      );

    const { access_token, expires_in } = (await response.json()) as {
      access_token: string;
      expires_in: number;
    };
    const token = {
      value: access_token,
      expires: Date.now() + expires_in * 1000,
    };
    await sharedToken.write(this.key, token);
    return token;
  }
}

type Token = { value: string; expires: number };

/*
  The access token, kept in the Workers Cache API so that a fresh isolate
  (most requests, at HareWare's traffic) reads it rather than signing again.
  The cache stays in one data center, is reachable only from this zone's
  Workers, and is keyed under a hostname that cannot resolve, so no request
  from outside can be answered from it. It lives until a minute or two before
  Google's expiry. On workers.dev, in tests, or if the cache fails, every
  call simply signs, as before.
*/
const sharedToken = {
  key: (account: ServiceAccount) =>
    `https://google-token.hareware.invalid/${encodeURIComponent(account.client_email)}`,

  cache: () => (globalThis as { caches?: { default?: Cache } }).caches?.default,

  async read(account: ServiceAccount): Promise<Token | undefined> {
    try {
      const hit = await this.cache()?.match(this.key(account));
      if (!hit) return undefined;
      const token = (await hit.json()) as Token;
      return token.expires > Date.now() + 60_000 ? token : undefined;
    } catch {
      return undefined;
    }
  },

  async write(account: ServiceAccount, token: Token): Promise<void> {
    const seconds = Math.floor((token.expires - Date.now()) / 1000) - 120;
    if (seconds <= 0) return;
    try {
      await this.cache()?.put(
        this.key(account),
        Response.json(token, {
          headers: { "cache-control": `max-age=${seconds}` },
        }),
      );
    } catch {
      /* a token not shared is only signed again next time */
    }
  },
};

/* Google's error body names the cause (not shared, API disabled), and holds
   nothing secret */
async function refusal(response: Response): Promise<Error> {
  const detail = await response.text().catch(() => "");
  return new Error(
    `google sheets answered ${response.status}: ${detail.slice(0, 300)}`,
  );
}

function parseKey(keyJson: string): ServiceAccount {
  const parsed = JSON.parse(keyJson) as Partial<ServiceAccount>;
  if (!parsed.client_email || !parsed.private_key)
    throw new Error(
      "the service account key is missing client_email or private_key",
    );
  return { client_email: parsed.client_email, private_key: parsed.private_key };
}

/** how many columns the widest of these rows has */
export const widest = (rows: Rows) =>
  rows.reduce((most, row) => Math.max(most, row.length), 0);

/** 'Tab name', which A1 notation needs for any title with a space in it */
function quote(title: string) {
  return `'${title.replace(/'/g, "''")}'`;
}

async function signJwt(key: ServiceAccount, claims: Record<string, unknown>) {
  const encode = (value: unknown) =>
    base64url(new TextEncoder().encode(JSON.stringify(value)));
  const unsigned = `${encode({ alg: "RS256", typ: "JWT" })}.${encode(claims)}`;

  const der = Uint8Array.from(
    atob(key.private_key.replace(/-----[^-]+-----|\s/g, "")),
    (char) => char.charCodeAt(0),
  );
  const cryptoKey = await crypto.subtle.importKey(
    "pkcs8",
    der,
    { name: "RSASSA-PKCS1-v1_5", hash: "SHA-256" },
    false,
    ["sign"],
  );
  const signature = await crypto.subtle.sign(
    "RSASSA-PKCS1-v1_5",
    cryptoKey,
    new TextEncoder().encode(unsigned),
  );

  return `${unsigned}.${base64url(new Uint8Array(signature))}`;
}

function base64url(bytes: Uint8Array) {
  let binary = "";
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary)
    .replace(/\+/g, "-")
    .replace(/\//g, "_")
    .replace(/=+$/, "");
}
