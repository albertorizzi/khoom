// Where the dApp finds the Khoom API. `frontend/.env.local` carries it
// (`NEXT_PUBLIC_API_URL`); without it, the local backend of `just backend`.
// The network the dApp runs against lives in `lib/network.ts`.

export const API_URL = process.env.NEXT_PUBLIC_API_URL ?? "http://localhost:4000";
