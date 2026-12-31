import { useState, useEffect } from "react";
import { useStoreAuth } from "@/hooks/useStoreAuth";
import { useLocation } from "wouter";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Button } from "@/components/ui/button";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Building2, User, Lock, Store, Loader2, Eye, EyeOff, ArrowLeft, ChevronRight, CheckCircle } from "lucide-react";

type LoginStep = "credentials" | "store-selection";

interface AvailableStore {
  kodeGudang: string;
  namaGudang: string;
}

export default function Login() {
  const { user, loginMutation, validateMutation } = useStoreAuth();
  const [, setLocation] = useLocation();

  const [step, setStep] = useState<LoginStep>("credentials");
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const [storeCode, setStoreCode] = useState("");
  const [storePassword, setStorePassword] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [showStorePassword, setShowStorePassword] = useState(false);
  
  const [scopeType, setScopeType] = useState<string>("");
  const [availableStores, setAvailableStores] = useState<AvailableStore[]>([]);
  const [staffName, setStaffName] = useState("");

  useEffect(() => {
    if (user) {
      setLocation("/");
    }
  }, [user, setLocation]);

  const handleValidateCredentials = async (e: React.FormEvent) => {
    e.preventDefault();
    
    validateMutation.mutate(
      { username, password },
      {
        onSuccess: (data) => {
          setScopeType(data.scopeType);
          setAvailableStores(data.availableStores);
          setStaffName(data.staffName);
          
          if (data.scopeType === "all") {
            loginMutation.mutate({
              username,
              password,
            });
          } else if (data.scopeType === "assigned") {
            loginMutation.mutate({
              username,
              password,
            });
          } else {
            setStep("store-selection");
          }
        },
      }
    );
  };

  const handleStoreLogin = (e: React.FormEvent) => {
    e.preventDefault();
    
    loginMutation.mutate({
      username,
      password,
      store_id: storeCode,
      store_password: scopeType === "own" ? storePassword : undefined,
    });
  };

  const handleStoreSelect = (value: string) => {
    setStoreCode(value);
  };

  const handleBack = () => {
    setStep("credentials");
    setStoreCode("");
    setStorePassword("");
    setScopeType("");
    setAvailableStores([]);
    validateMutation.reset();
    loginMutation.reset();
  };

  return (
    <div className="min-h-screen flex items-center justify-center bg-gradient-to-br from-blue-50 to-indigo-100 dark:from-gray-900 dark:to-gray-800">
      <Card className="w-full max-w-md">
        <CardHeader>
          <CardTitle className="text-2xl font-bold">SalesCompass</CardTitle>
          <CardDescription>
            {step === "credentials"
              ? "Enter your credentials to access the system"
              : scopeType === "own"
                ? "Enter your store information to continue"
                : "Select a store to continue"}
          </CardDescription>
        </CardHeader>
        <CardContent>
          {/* Step indicator */}
          <div className="flex items-center gap-2 mb-6 text-sm">
            <div className={`flex items-center gap-1 ${step === "credentials" ? "text-blue-600 font-medium" : "text-green-600"}`}>
              {step === "credentials" ? (
                <div className="w-6 h-6 rounded-full bg-blue-100 dark:bg-blue-900 flex items-center justify-center text-blue-600 text-xs font-bold">1</div>
              ) : (
                <CheckCircle className="h-5 w-5" />
              )}
              <span>Credentials</span>
            </div>
            <ChevronRight className="h-4 w-4 text-gray-400" />
            <div className={`flex items-center gap-1 ${step === "store-selection" ? "text-blue-600 font-medium" : "text-gray-400"}`}>
              <div className={`w-6 h-6 rounded-full flex items-center justify-center text-xs font-bold ${step === "store-selection" ? "bg-blue-100 dark:bg-blue-900 text-blue-600" : "bg-gray-100 dark:bg-gray-800 text-gray-400"}`}>2</div>
              <span>Store</span>
            </div>
          </div>

          {step === "credentials" && (
            <form onSubmit={handleValidateCredentials} className="space-y-4">
              <div className="space-y-4">
                <div className="text-sm font-medium text-muted-foreground flex items-center gap-2">
                  <User className="h-4 w-4" />
                  User Credentials
                </div>
                
                <div className="space-y-2">
                  <Label htmlFor="username">Username or Email</Label>
                  <Input
                    id="username"
                    type="text"
                    placeholder="Enter your NIK or email"
                    value={username}
                    onChange={(e) => setUsername(e.target.value)}
                    required
                    data-testid="input-username"
                  />
                </div>

                <div className="space-y-2">
                  <Label htmlFor="password">Password</Label>
                  <div className="relative">
                    <Input
                      id="password"
                      type={showPassword ? "text" : "password"}
                      placeholder="Enter your password"
                      value={password}
                      onChange={(e) => setPassword(e.target.value)}
                      required
                      data-testid="input-password"
                      className="pr-10"
                    />
                    <button
                      type="button"
                      onClick={() => setShowPassword(!showPassword)}
                      className="absolute inset-y-0 right-0 pr-3 flex items-center text-gray-400 hover:text-gray-600"
                      data-testid="button-toggle-password"
                    >
                      {showPassword ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
                    </button>
                  </div>
                </div>
              </div>

              {validateMutation.isError && (
                <Alert variant="destructive">
                  <AlertDescription>
                    {validateMutation.error?.message || "Authentication failed. Please check your credentials."}
                  </AlertDescription>
                </Alert>
              )}

              <Button
                type="submit"
                className="w-full"
                disabled={validateMutation.isPending || loginMutation.isPending}
                data-testid="button-next"
              >
                {validateMutation.isPending || loginMutation.isPending ? (
                  <>
                    <Loader2 className="mr-2 h-4 w-4 animate-spin" />
                    Verifying...
                  </>
                ) : (
                  <>
                    Next
                    <ChevronRight className="ml-2 h-4 w-4" />
                  </>
                )}
              </Button>
            </form>
          )}

          {step === "store-selection" && (
            <form onSubmit={handleStoreLogin} className="space-y-4">
              <div className="bg-green-50 dark:bg-green-950 p-3 rounded border border-green-200 dark:border-green-800 mb-4">
                <p className="text-sm text-green-800 dark:text-green-200">
                  Welcome, <strong>{staffName}</strong>
                </p>
              </div>

              <div className="space-y-4">
                <div className="text-sm font-medium text-muted-foreground flex items-center gap-2">
                  <Store className="h-4 w-4" />
                  {scopeType === "own" ? "Store Information" : "Select Store"}
                </div>
                
                {scopeType === "own" ? (
                  <>
                    <div className="space-y-2">
                      <Label htmlFor="store_id">Store Code</Label>
                      <Input
                        id="store_id"
                        type="text"
                        placeholder="e.g., B-C.SC"
                        value={storeCode}
                        onChange={(e) => setStoreCode(e.target.value)}
                        required
                        data-testid="input-store-id"
                      />
                    </div>

                    <div className="space-y-2">
                      <Label htmlFor="store_password">Store Password</Label>
                      <div className="relative">
                        <Input
                          id="store_password"
                          type={showStorePassword ? "text" : "password"}
                          placeholder="Enter store password"
                          value={storePassword}
                          onChange={(e) => setStorePassword(e.target.value)}
                          required
                          data-testid="input-store-password"
                          className="pr-10"
                        />
                        <button
                          type="button"
                          onClick={() => setShowStorePassword(!showStorePassword)}
                          className="absolute inset-y-0 right-0 pr-3 flex items-center text-gray-400 hover:text-gray-600"
                          data-testid="button-toggle-store-password"
                        >
                          {showStorePassword ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
                        </button>
                      </div>
                    </div>
                  </>
                ) : (
                  <div className="space-y-2">
                    <Label>Select Store</Label>
                    <Select value={storeCode} onValueChange={handleStoreSelect}>
                      <SelectTrigger data-testid="select-store">
                        <SelectValue placeholder="Choose a store..." />
                      </SelectTrigger>
                      <SelectContent>
                        {availableStores.map((store) => (
                          <SelectItem key={store.kodeGudang} value={store.kodeGudang}>
                            {store.kodeGudang} - {store.namaGudang}
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                  </div>
                )}
              </div>

              {loginMutation.isError && (
                <Alert variant="destructive">
                  <AlertDescription>
                    {loginMutation.error?.message || "Login failed. Please check your store credentials."}
                  </AlertDescription>
                </Alert>
              )}

              <div className="flex gap-2">
                <Button
                  type="button"
                  variant="outline"
                  onClick={handleBack}
                  disabled={loginMutation.isPending}
                  data-testid="button-back"
                >
                  <ArrowLeft className="mr-2 h-4 w-4" />
                  Back
                </Button>
                <Button
                  type="submit"
                  className="flex-1"
                  disabled={loginMutation.isPending || !storeCode}
                  data-testid="button-login"
                >
                  {loginMutation.isPending ? (
                    <>
                      <Loader2 className="mr-2 h-4 w-4 animate-spin" />
                      Logging in...
                    </>
                  ) : (
                    <>
                      <Lock className="mr-2 h-4 w-4" />
                      Login
                    </>
                  )}
                </Button>
              </div>
            </form>
          )}

          <div className="mt-6 text-sm text-muted-foreground">
            <div className="mt-4">
              <p className="mb-2">Access levels:</p>
              <ul className="space-y-1 text-xs">
                <li>• <strong>System Administrator:</strong> Full system access (all stores)</li>
                <li>• <strong>Supervisor:</strong> Assigned stores access</li>
                <li>• <strong>SPG:</strong> Own store access (requires store password)</li>
                <li>• <strong>Stockist:</strong> Stock management</li>
              </ul>
            </div>
          </div>
        </CardContent>
      </Card>
    </div>
  );
}
