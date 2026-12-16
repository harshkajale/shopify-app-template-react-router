import type { LoaderFunctionArgs } from "react-router";
import { redirect } from "react-router";

// The breadcrumb/app icon in the Shopify admin can open the app root without
// `shop`/`host` query params. Redirect into the embedded app and let
// `authenticate.admin` render App Bridge to recover the session instead of
// showing the template's standalone login form.
export const loader = async ({ request }: LoaderFunctionArgs) => {
  const url = new URL(request.url);
  const search = url.searchParams.toString();
  throw redirect(`/app${search ? `?${search}` : ""}`);
};
