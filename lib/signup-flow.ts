export type SignupDetails = {
  fullName: string;
  email: string;
  mobile: string;
  birthday: string;
  birthPlace: string;
  pin: string;
};

type SignupResult =
  | { status: "signed-in"; fullName: string; mobile: string }
  | { status: "created" }
  | { status: "rejected"; message: string }
  | { status: "uncertain" };

export async function createAccount(details: SignupDetails, request: typeof fetch = fetch): Promise<SignupResult> {
  let registered = false;
  try {
    const response = await request("/api/manny-pay/signup", {
      method: "POST", credentials: "same-origin", headers: { "Content-Type": "application/json" },
      body: JSON.stringify(details),
    });
    const result = await response.json();
    if (!response.ok || !result.ok) {
      return response.status >= 500 ? { status: "uncertain" } : { status: "rejected", message: result.message || "Unable to create your account. Please try again." };
    }
    registered = true;
    const login = await request("/api/manny-pay/login", {
      method: "POST", credentials: "same-origin", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ phone: details.mobile, pin: details.pin }),
    });
    const loginResult = await login.json();
    if (!login.ok || !loginResult.ok || !loginResult.wallet) return { status: "created" };
    return { status: "signed-in", fullName: loginResult.wallet.fullName || details.fullName, mobile: loginResult.wallet.mobile || details.mobile };
  } catch {
    return { status: registered ? "created" : "uncertain" };
  }
}
