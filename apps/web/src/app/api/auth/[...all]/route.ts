import { getAuth } from "@/lib/auth";

// better-auth handles every /api/auth/* call and validates its own input.
const handler = (request: Request) => getAuth().handler(request);

export { handler as GET, handler as POST };
