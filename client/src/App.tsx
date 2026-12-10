import { Route, Switch, Redirect, Router } from "wouter";
import { useHashLocation } from "wouter/use-hash-location";
import { isNative } from "@/lib/native";
import { Loader2 } from "lucide-react";
import { useMe } from "@/lib/hooks";
import { ToastProvider } from "@/components/Toast";
import Landing from "@/pages/Landing";
import AuthPage from "@/pages/Auth";
import Dashboard from "@/pages/Dashboard";
import Explorar from "@/pages/Explorar";
import Notifications from "@/pages/Notifications";
const Opiniones = lazy(() => import("@/pages/Opiniones"));
const Administracion = lazy(() => import("@/pages/Administracion"));
const Creador = lazy(() => import("@/pages/Creador"));
const ComicGenerator = lazy(() => import("@/pages/ComicGenerator"));
const Studio = lazy(() => import("@/pages/Studio"));
import Pricing from "@/pages/Pricing";
import Account from "@/pages/Account";
import { ForgotPassword, ResetPassword, VerifyEmail } from "@/pages/Recover";
import NotFound from "@/pages/NotFound";
import { ConsentGate } from "@/components/Consent";
const Privacidad = lazy(() => import("@/pages/Legal").then((m) => ({ default: m.Privacidad })));
const Terminos = lazy(() => import("@/pages/Legal").then((m) => ({ default: m.Terminos })));
const Normas = lazy(() => import("@/pages/Legal").then((m) => ({ default: m.Normas })));
const Soporte = lazy(() => import("@/pages/Legal").then((m) => ({ default: m.Soporte })));
import { ErrorBoundary } from "@/components/ErrorBoundary";
import { lazy, Suspense, type ReactNode, useState, useEffect } from "react";
import { getSavedTheme, applyTheme } from "@/lib/theme";

function Protected({ children }: { children: ReactNode }) {
  const { user, loading } = useMe();
  if (loading) return <div className="grid min-h-screen place-items-center"><Loader2 className="h-8 w-8 animate-spin" aria-label="Cargando" /></div>;
  if (!user) return <Redirect to="/login" />;
  return <>{children}<ConsentGate /></>;
}

export default function App() {
  const [, setTheme] = useState<"light" | "dark">("light");

  useEffect(() => {
    const saved = getSavedTheme();
    applyTheme(saved);
    
  }, []);

  return (
    <ToastProvider>
      <ErrorBoundary>
        <Router hook={isNative ? useHashLocation : undefined}>
        <Suspense fallback={<div className="grid min-h-screen place-items-center"><Loader2 className="h-8 w-8 animate-spin" aria-label="Cargando" /></div>}>
        <Switch>
          <Route path="/" component={Landing} />
          <Route path="/login"><AuthPage mode="login" /></Route>
          <Route path="/registro"><AuthPage mode="register" /></Route>
          <Route path="/olvide" component={ForgotPassword} />
          <Route path="/restablecer" component={ResetPassword} />
          <Route path="/verificar" component={VerifyEmail} />
          <Route path="/explorar" component={Explorar} />
          <Route path="/precios" component={Pricing} />
          <Route path="/opiniones" component={Opiniones} />
          <Route path="/privacidad" component={Privacidad} />
          <Route path="/terminos" component={Terminos} />
          <Route path="/normas" component={Normas} />
          <Route path="/soporte" component={Soporte} />
          <Route path="/privacy"><Redirect to="/privacidad" /></Route>
          <Route path="/terms"><Redirect to="/terminos" /></Route>
          <Route path="/support"><Redirect to="/soporte" /></Route>
          <Route path="/admin"><Protected><Administracion /></Protected></Route>
          <Route path="/pricing"><Redirect to="/precios" /></Route>
          <Route path="/creador/:userId"><Creador /></Route>
          <Route path="/generar"><Protected><ComicGenerator /></Protected></Route>
          <Route path="/dashboard"><Protected><Dashboard /></Protected></Route>
          <Route path="/account"><Protected><Account /></Protected></Route>
          <Route path="/notifications"><Protected><Notifications /></Protected></Route>
          <Route path="/studio/:id">{ (p) => <Protected><Studio id={Number(p.id)} /></Protected> }</Route>
          <Route component={NotFound} />
        </Switch>
        </Suspense>
        </Router>
      </ErrorBoundary>
    </ToastProvider>
  );
}
