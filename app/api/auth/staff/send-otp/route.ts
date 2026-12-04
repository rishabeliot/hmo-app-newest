import { NextRequest } from "next/server";
import { apiUrl, relayJson } from "../../../_lib/backend";

export async function POST(req: NextRequest) {
  const body = await req.text();
  const res = await fetch(`${apiUrl()}/auth/staff/send-otp`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body,
  });
  return relayJson(res);
}
