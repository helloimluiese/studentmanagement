import { createContext, useContext, type ReactNode } from "react";
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { apiRequest, getQueryFn } from "@/lib/queryClient";
import type { WorkspaceAccess } from "@shared/staffAccess";

type User = WorkspaceAccess & { id: number; username: string };
type Credentials = { username: string; password: string };

type AuthContextType = {
  user: User | null;
  isLoading: boolean;
  error: Error | null;
  retry: () => void;
  login: (data: Credentials) => Promise<void>;
  logout: () => Promise<void>;
};

const AuthContext = createContext<AuthContextType | null>(null);
const userKey = ["/api/user"] as const;

export function AuthProvider({ children }: { children: ReactNode }) {
  const queryClient = useQueryClient();
  const session = useQuery<User | null>({
    queryKey: userKey,
    queryFn: getQueryFn<User | null>({ on401: "returnNull" }),
    staleTime: 60_000,
    refetchOnWindowFocus: true,
    refetchInterval: query => query.state.data?.role === "staff" ? 30_000 : false,
  });

  const resetSession = (user: User | null) => {
    queryClient.removeQueries({ predicate: query => query.queryKey[0] !== userKey[0] });
    queryClient.getMutationCache().clear();
    queryClient.setQueryData(userKey, user);
  };

  const loginMutation = useMutation({
    mutationFn: async (credentials: Credentials): Promise<{ user: User }> =>
      (await apiRequest("POST", "/api/login", credentials)).json(),
    onSuccess: data => resetSession(data.user),
  });
  const logoutMutation = useMutation({
    mutationFn: () => apiRequest("POST", "/api/logout"),
    onSuccess: () => resetSession(null),
  });

  return (
    <AuthContext.Provider value={{
      user: session.data ?? null,
      isLoading: session.isPending,
      error: session.data ? null : session.error,
      retry: () => { void session.refetch(); },
      login: async data => { await loginMutation.mutateAsync(data); },
      logout: async () => { await logoutMutation.mutateAsync(); },
    }}>
      {children}
    </AuthContext.Provider>
  );
}

export function useAuth() {
  const context = useContext(AuthContext);
  if (!context) throw new Error("useAuth must be used within AuthProvider");
  return context;
}
