import { useState } from "react";
import { useQuery, useMutation } from "@tanstack/react-query";
import { apiRequest, queryClient } from "@/lib/queryClient";
import { useToast } from "@/hooks/use-toast";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Badge } from "@/components/ui/badge";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Switch } from "@/components/ui/switch";
import { Edit, Trash2, UserPlus, Eye, EyeOff } from "lucide-react";
import type { User } from "@shared/schema";
import { defaultStaffPages, staffPageLabels, staffPages, type StaffPage } from "@shared/staffAccess";

type Account = Pick<User, "id" | "username" | "role" | "staffPages" | "isActive" | "createdAt">;
const initialForm = { username: "", password: "", role: "staff", isActive: true, staffPages: [...defaultStaffPages] };

export function AdminAccountsSettings() {
  const { toast } = useToast();
  const [isAddOpen, setIsAddOpen] = useState(false);
  const [editingUser, setEditingUser] = useState<Account | null>(null);
  const [showPassword, setShowPassword] = useState(false);

  const [formData, setFormData] = useState(initialForm);

  const { data: users, isLoading, isError, refetch } = useQuery<Account[]>({
    queryKey: ["/api/users"],
  });

  const createMutation = useMutation({
    mutationFn: async (data: typeof formData) => {
      const res = await apiRequest("POST", "/api/users", data);
      return res.json();
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["/api/users"] });
      toast({ title: "Success", description: "Account created successfully" });
      setIsAddOpen(false);
      resetForm();
    },
    onError: (err: Error) => {
      toast({ title: "Error", description: err.message, variant: "destructive" });
    },
  });

  const updateMutation = useMutation({
    mutationFn: async (data: { id: number; updates: Partial<typeof formData> }) => {
      const res = await apiRequest("PUT", `/api/users/${data.id}`, data.updates);
      return res.json();
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["/api/users"] });
      toast({ title: "Success", description: "Account updated successfully" });
      setEditingUser(null);
      resetForm();
    },
    onError: (err: Error) => {
      toast({ title: "Error", description: err.message, variant: "destructive" });
    },
  });

  const deleteMutation = useMutation({
    mutationFn: async (id: number) => {
      await apiRequest("DELETE", `/api/users/${id}`);
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["/api/users"] });
      toast({ title: "Success", description: "Account deleted successfully" });
    },
    onError: (err: Error) => {
      toast({ title: "Error", description: err.message, variant: "destructive" });
    },
  });

  const resetForm = () => {
    setFormData(initialForm);
  };

  const handleSave = () => {
    if (!formData.username) {
      toast({ title: "Validation Error", description: "Username is required", variant: "destructive" });
      return;
    }
    
    if (editingUser) {
      const updates: Partial<typeof formData> = { role: formData.role, isActive: formData.isActive,
        ...(formData.role === "staff" ? { staffPages: formData.staffPages } : {}) };
      if (formData.password) updates.password = formData.password;
      updateMutation.mutate({ id: editingUser.id, updates });
    } else {
      if (!formData.password) {
        toast({ title: "Validation Error", description: "Password is required for new accounts", variant: "destructive" });
        return;
      }
      createMutation.mutate(formData);
    }
  };

  const openEdit = (user: Account) => {
    setEditingUser(user);
    setFormData({
      username: user.username,
      password: "", // don't show existing password
      role: user.role,
      isActive: user.isActive,
      staffPages: [...(user.staffPages ?? defaultStaffPages)],
    });
  };
  const changePage = (page: StaffPage, checked: boolean) => {
    setFormData(current => ({ ...current, staffPages: checked
      ? [...new Set([...current.staffPages, page])] : current.staffPages.filter(id => id !== page) }));
  };

  return (
    <div className="max-w-4xl space-y-4">
      <div className="flex justify-end">
        <Button onClick={() => { resetForm(); setIsAddOpen(true); }} className="gap-2">
          <UserPlus className="h-4 w-4" /> Add account
        </Button>
      </div>

      <div className="rounded-md border bg-card">
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>Username</TableHead>
              <TableHead>Role</TableHead>
              <TableHead>Status</TableHead>
              <TableHead>Created</TableHead>
              <TableHead className="text-right">Actions</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {isLoading ? (
              <TableRow><TableCell colSpan={5} className="text-center py-8">Loading accounts...</TableCell></TableRow>
            ) : isError || !users ? (
              <TableRow><TableCell colSpan={5} className="text-center py-8 text-rose-500">
                <p>Could not load accounts.</p>
                <Button className="mt-2" variant="outline" size="sm" onClick={() => void refetch()}>Retry</Button>
              </TableCell></TableRow>
            ) : users.length === 0 ? (
              <TableRow><TableCell colSpan={5} className="text-center py-8">No accounts found</TableCell></TableRow>
            ) : (
              users.map((user) => (
                <TableRow key={user.id}>
                  <TableCell className="font-medium">{user.username}</TableCell>
                  <TableCell>
                    <Badge variant="outline" className={user.role === "admin" ? "font-semibold" : ""}>
                      {user.role === "admin" ? "Administrator" : user.role === "staff" ? "Staff" : "User"}
                    </Badge>
                    {user.role === "staff" && <p className="mt-1 text-xs text-muted-foreground">{(user.staffPages ?? defaultStaffPages).length} pages enabled</p>}
                  </TableCell>
                  <TableCell>
                    {user.isActive ? (
                      <Badge className="bg-emerald-100 text-emerald-800 hover:bg-emerald-100 border-none">Active</Badge>
                    ) : (
                      <Badge variant="secondary">Inactive</Badge>
                    )}
                  </TableCell>
                  <TableCell className="text-sm text-slate-500">
                    {new Date(user.createdAt).toLocaleDateString()}
                  </TableCell>
                  <TableCell className="text-right">
                    <div className="flex justify-end gap-2">
                      <Button variant="ghost" size="icon" onClick={() => openEdit(user)} title="Edit user" aria-label={`Edit account ${user.username}`}>
                        <Edit className="h-4 w-4 text-slate-500" />
                      </Button>
                      <Button 
                        variant="ghost" 
                        size="icon" 
                        onClick={() => {
                          if (confirm(`Are you sure you want to delete ${user.username}?`)) {
                            deleteMutation.mutate(user.id);
                          }
                        }}
                        title="Delete user"
                      >
                        <Trash2 className="h-4 w-4 text-rose-500" />
                      </Button>
                    </div>
                  </TableCell>
                </TableRow>
              ))
            )}
          </TableBody>
        </Table>
      </div>

      <Dialog open={isAddOpen || Boolean(editingUser)} onOpenChange={(open) => {
        if (!open) {
          setIsAddOpen(false);
          setEditingUser(null);
          setShowPassword(false);
        }
      }}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>{editingUser ? "Edit Account" : "Add Staff Account"}</DialogTitle>
            <DialogDescription>
              {editingUser ? "Update credentials and access levels." : "Create an account for a staff member."}
            </DialogDescription>
          </DialogHeader>

          <div className="grid gap-4 py-4">
            <div className="space-y-2">
              <Label>Username</Label>
              <Input 
                value={formData.username} 
                onChange={(e) => setFormData(prev => ({ ...prev, username: e.target.value }))}
                disabled={Boolean(editingUser)} // don't allow changing username
                placeholder="e.g. admin_john"
              />
            </div>
            
            <div className="space-y-2">
              <Label>{editingUser ? "New Password (leave blank to keep current)" : "Password"}</Label>
              <div className="relative">
                <Input 
                  type={showPassword ? "text" : "password"}
                  value={formData.password} 
                  onChange={(e) => setFormData(prev => ({ ...prev, password: e.target.value }))}
                  placeholder={editingUser ? "••••••••" : "Choose a secure password"}
                  className="pr-10"
                />
                <button
                  type="button"
                  onClick={() => setShowPassword(!showPassword)}
                  className="absolute right-3 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600 transition-colors"
                  aria-label={showPassword ? "Hide password" : "Show password"}
                >
                  {showPassword ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
                </button>
              </div>
            </div>

            <div className="grid grid-cols-2 gap-4">
              <div className="space-y-2">
                <Label>Role</Label>
                <Select value={formData.role} onValueChange={(val) => setFormData(prev => ({ ...prev, role: val }))}>
                  <SelectTrigger><SelectValue /></SelectTrigger>
                  <SelectContent>
                    <SelectItem value="admin">Head</SelectItem>
                    <SelectItem value="staff">Staff</SelectItem>
                    <SelectItem value="user">User</SelectItem>
                  </SelectContent>
                </Select>
              </div>

              <div className="space-y-3">
                <Label>Account Status</Label>
                <div className="flex items-center space-x-2 pt-1">
                  <Switch 
                    checked={formData.isActive}
                    onCheckedChange={(checked) => setFormData(prev => ({ ...prev, isActive: checked }))}
                  />
                  <span className="text-sm font-medium">{formData.isActive ? "Active" : "Inactive"}</span>
                </div>
              </div>
            </div>
            {formData.role === "staff" && (
              <fieldset className="rounded-xl border bg-muted/25 px-3 pb-3">
                <legend className="px-1 text-sm font-semibold">Page access</legend>
                <div className="mt-1 grid gap-1 sm:grid-cols-2">
                  {staffPages.map(page => (
                    <label key={page} className="flex min-h-10 items-center justify-between gap-2 rounded-lg px-2 text-sm hover:bg-muted">
                      {staffPageLabels[page]}
                      <Switch checked={formData.staffPages.includes(page)} onCheckedChange={checked => changePage(page, checked)} />
                    </label>
                  ))}
                </div>
                {formData.staffPages.length === 0 && <p className="mt-2 px-2 text-xs text-muted-foreground">This account will have no workspace pages.</p>}
              </fieldset>
            )}
          </div>

          <DialogFooter>
            <Button variant="outline" onClick={() => { setIsAddOpen(false); setEditingUser(null); }}>Cancel</Button>
            <Button 
              onClick={handleSave} 
              disabled={createMutation.isPending || updateMutation.isPending}
            >
              {createMutation.isPending || updateMutation.isPending ? "Saving..." : "Save Account"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
