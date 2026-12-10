import type { ReactNode } from "react";
import { Link } from "wouter";
import { Page } from "@/components/Layout";
import { useConfig } from "@/lib/hooks";

/**
 * Textos legales de ComicKlu. Son un borrador preparado para el lanzamiento y deben revisarse por un
 * profesional del derecho antes de publicarse como definitivos. Cambia LEGAL_UPDATED (y TERMS_VERSION en
 * server/compliance.ts) cada vez que cambie su contenido para pedir de nuevo la aceptación.
 */
export const LEGAL_UPDATED = "10 de diciembre de 2026";

function Doc({ title, children }: { title: string; children: ReactNode }) {
  return (
    <Page>
      <article className="frame mx-auto max-w-3xl space-y-4 p-6 leading-relaxed sm:p-10 [&_h2]:mt-8 [&_h2]:text-xl [&_h2]:font-extrabold [&_li]:ml-5 [&_li]:list-disc [&_p]:text-[15px]">
        <h1 className="title-comic text-4xl sm:text-5xl">{title}</h1>
        <p className="text-sm text-ink/60">Última actualización: {LEGAL_UPDATED}</p>
        {children}
        <nav className="mt-10 flex flex-wrap gap-3 border-t-2 border-ink/20 pt-4 text-sm font-bold" aria-label="Documentos legales">
          <Link href="/privacidad" className="underline">Aviso de privacidad</Link>
          <Link href="/terminos" className="underline">Términos y condiciones</Link>
          <Link href="/normas" className="underline">Normas de la comunidad</Link>
          <Link href="/soporte" className="underline">Soporte y contacto</Link>
        </nav>
      </article>
    </Page>
  );
}

function useLegalInfo() {
  const cfg = useConfig();
  return {
    owner: cfg?.legal?.owner || "ComicKlu",
    address: cfg?.legal?.address || "",
    email: cfg?.legal?.supportEmail || "",
  };
}

function Contact() {
  const { email } = useLegalInfo();
  return email
    ? <a className="font-bold underline" href={`mailto:${email}`}>{email}</a>
    : <Link href="/soporte" className="font-bold underline">la página de Soporte</Link>;
}

export function Privacidad() {
  const { owner, address } = useLegalInfo();
  return (
    <Doc title="Aviso de privacidad">
      <h2>1. Responsable</h2>
      <p>{owner}{address ? `, con domicilio en ${address},` : ""} (en adelante, «ComicKlu») es responsable del tratamiento de tus datos personales conforme a la Ley Federal de Protección de Datos Personales en Posesión de los Particulares (México), y, cuando aplique, al Reglamento General de Protección de Datos (UE) y a otras leyes de privacidad. Contacto de privacidad: <Contact />.</p>

      <h2>2. Datos que tratamos</h2>
      <ul>
        <li><b>Cuenta:</b> nombre, correo electrónico, contraseña (guardada solo como huella cifrada, nunca en texto), fecha de alta, plan y estado de suscripción.</li>
        <li><b>Contenido que creas:</b> ideas, guiones, diálogos, narraciones, títulos, imágenes que subes (por ejemplo, referencias de personajes), imágenes, voces, PDF y videos generados.</li>
        <li><b>Uso del servicio:</b> contadores mensuales de consumo, descargas, registros técnicos de seguridad (dirección IP cifrada con huella, fecha y tipo de petición) y, si usas la app, el identificador de notificaciones.</li>
        <li><b>Pagos:</b> los procesa Stripe. ComicKlu no ve ni guarda los datos de tu tarjeta; solo un identificador de cliente y el estado de la suscripción.</li>
        <li><b>Interacción social (opcional):</b> cómics que publicas, me gusta, seguidores, comentarios, denuncias y bloqueos.</li>
      </ul>
      <p>No tratamos datos personales sensibles a propósito. No subas fotos de terceros sin su permiso ni datos sensibles en tus historias.</p>

      <h2>3. Finalidades</h2>
      <p><b>Necesarias para el servicio:</b> crear y proteger tu cuenta; generar, guardar y exportar tus historietas; aplicar los límites de tu plan; cobrar y gestionar suscripciones; enviarte correos operativos (verificación, recuperación de contraseña, avisos de cobro); prevenir abuso y fraude; moderar el contenido público; cumplir obligaciones legales.</p>
      <p><b>Secundarias (puedes oponerte en cualquier momento):</b> notificaciones de actividad social y mejoras del servicio a partir de estadísticas agregadas. No vendemos tus datos, no mostramos publicidad de terceros y no te rastreamos en otras apps o sitios.</p>

      <h2>4. Inteligencia artificial y proveedores (transferencias y remisiones)</h2>
      <p>Para generar historias, imágenes y voces, ComicKlu envía <b>solo el texto o la imagen necesarios para cada petición</b> (tu idea, guion, diálogos, prompts y, si eres Premium, la imagen de referencia del personaje) a proveedores de inteligencia artificial. No enviamos tu nombre, tu correo ni tu contraseña. Antes de usar la IA te pedimos <b>permiso explícito</b>, que puedes retirar en <Link href="/account" className="underline">Cuenta</Link>; sin ese permiso las funciones de IA no se ejecutan.</p>
      <p>Según la configuración del servicio, pueden intervenir los siguientes encargados, algunos ubicados fuera de México (principalmente en Estados Unidos y la Unión Europea):</p>
      <ul>
        <li><b>Cloudflare Workers AI</b>: generación de texto, imágenes y voz.</li>
        <li>Proveedores de IA de respaldo cuando estén activados: Google (Gemini), Groq, Hugging Face, Pollinations u OpenAI.</li>
        <li><b>Supabase</b>: base de datos y almacenamiento de archivos.</li>
        <li><b>Vercel</b>: alojamiento de la aplicación.</li>
        <li><b>Stripe</b>: pagos y suscripciones.</li>
        <li>Proveedor de correo electrónico: envío de correos operativos.</li>
      </ul>
      <p>Estos proveedores tratan los datos por cuenta de ComicKlu y bajo sus propias garantías de seguridad. No se necesita tu consentimiento para las remisiones a encargados necesarias para prestar el servicio, salvo el permiso de IA descrito arriba.</p>

      <h2>5. Conservación</h2>
      <p>Guardamos tus datos mientras tengas una cuenta. Si la borras, eliminamos de inmediato tu cuenta, tus cómics, tus archivos, tus consentimientos y tu actividad social. Pueden conservarse copias de seguridad cifradas hasta 30 días y los registros de cobro que la ley fiscal obliga a guardar (los conserva Stripe).</p>

      <h2>6. Tus derechos (ARCO y revocación)</h2>
      <p>Puedes <b>acceder</b>, <b>rectificar</b>, <b>cancelar</b> u <b>oponerte</b> al tratamiento de tus datos, <b>retirar tu consentimiento</b> y pedir su <b>portabilidad</b>:</p>
      <ul>
        <li>Descargar todos tus datos en un archivo desde <Link href="/account" className="underline">Cuenta → Mis datos</Link>.</li>
        <li>Corregir tus datos desde Cuenta o escribiéndonos.</li>
        <li>Borrar tu cuenta y tus datos desde Cuenta → Borrar mi cuenta (también en la app móvil).</li>
        <li>Retirar el permiso de IA desde Cuenta.</li>
        <li>Cualquier otra solicitud: escríbenos a <Contact /> indicando tu nombre, el correo de tu cuenta y lo que pides. Respondemos en un máximo de 20 días hábiles.</li>
      </ul>
      <p>Si consideras que no atendimos tu solicitud, puedes acudir a la autoridad de protección de datos de tu país (en México, la Secretaría Anticorrupción y Buen Gobierno).</p>

      <h2>7. Menores de edad</h2>
      <p>ComicKlu no está dirigido a menores de 13 años y no permite que se registren. Si tienes entre 13 y 17 años necesitas el permiso de tu madre, padre o tutor. Si sabes que un menor de 13 años nos dio sus datos, escríbenos y los borraremos.</p>

      <h2>8. Cookies y almacenamiento local</h2>
      <p>Usamos una única cookie técnica de sesión (necesaria para mantenerte conectado) y el almacenamiento del navegador para tus preferencias (como el tema claro u oscuro). No usamos cookies de publicidad ni de rastreo de terceros.</p>

      <h2>9. Seguridad</h2>
      <p>Conexiones cifradas (HTTPS), contraseñas con huella criptográfica, sesiones protegidas, acceso restringido a la base de datos y archivos privados con enlaces temporales. Ningún sistema es infalible: si detectamos una vulneración que te afecte, te avisaremos.</p>

      <h2>10. Cambios</h2>
      <p>Si cambiamos este aviso te lo mostraremos en la app y te pediremos aceptarlo de nuevo cuando el cambio sea importante.</p>
    </Doc>
  );
}

export function Terminos() {
  const { owner } = useLegalInfo();
  return (
    <Doc title="Términos y condiciones">
      <p>Estos términos regulan el uso de ComicKlu, servicio de {owner} para crear historietas con ayuda de inteligencia artificial, en la web y en la app móvil. Al crear una cuenta los aceptas junto con el <Link href="/privacidad" className="underline">Aviso de privacidad</Link> y las <Link href="/normas" className="underline">Normas de la comunidad</Link>.</p>

      <h2>1. Cuenta y edad mínima</h2>
      <p>Debes tener al menos 13 años. Si eres menor de edad necesitas el permiso de tu madre, padre o tutor, que acepta estos términos en tu nombre. Eres responsable de la seguridad de tu contraseña y de la actividad de tu cuenta. Una persona puede tener una sola cuenta gratuita.</p>

      <h2>2. Planes, límites y pagos</h2>
      <ul>
        <li>El plan <b>Gratis</b> no requiere tarjeta y tiene límites mensuales (incluidas 2 descargas PDF al mes). <b>Pro</b> incluye 8 descargas PDF al mes y <b>Premium</b> 15, además de los límites de IA de cada plan publicados en <Link href="/precios" className="underline">Precios</Link>.</li>
        <li>Los límites se renuevan el primer día de cada mes (hora UTC). Los cupos no usados no se acumulan.</li>
        <li>Las suscripciones se cobran por adelantado mediante Stripe y se renuevan automáticamente hasta que las canceles. Puedes cancelar en cualquier momento desde Cuenta; conservarás el plan hasta el final del periodo pagado.</li>
        <li>Salvo que la ley aplicable disponga otra cosa, los periodos ya iniciados no se reembolsan. Si un cobro fue un error, escríbenos y lo revisaremos.</li>
        <li>Los precios pueden cambiar; te avisaremos con antelación y el cambio se aplicará en tu siguiente renovación.</li>
      </ul>

      <h2>3. Tu contenido</h2>
      <p>Lo que creas es tuyo. Nos das una licencia limitada, gratuita y mundial para alojarlo, procesarlo (incluido el envío a proveedores de IA con tu permiso), mostrarlo y exportarlo, solo para prestarte el servicio y, si decides publicarlo en Explorar, para mostrarlo a otros usuarios. Puedes despublicarlo o borrarlo cuando quieras.</p>
      <p>Debes tener derecho a usar todo lo que subes (imágenes de referencia, textos, marcas o personajes). No subas imágenes de personas reales sin su permiso.</p>

      <h2>4. Contenido generado con IA</h2>
      <p>Los resultados de la IA pueden ser inexactos, parecerse a obras existentes o no ser exactamente lo que pediste. Revísalos antes de publicarlos o usarlos comercialmente. Según la legislación de tu país, una obra generada solo por IA puede no tener protección de derechos de autor. No garantizamos que un resultado concreto sea único.</p>

      <h2>5. Usos prohibidos</h2>
      <p>Están prohibidos los usos descritos en las <Link href="/normas" className="underline">Normas de la comunidad</Link>, intentar burlar los límites del plan (por ejemplo, con varias cuentas), automatizar el servicio sin permiso, atacarlo o revender su acceso.</p>

      <h2>6. Moderación y suspensión</h2>
      <p>Podemos retirar contenido que infrinja estos términos o la ley y suspender o cerrar cuentas que los incumplan gravemente o de forma reiterada. Si crees que nos equivocamos, escríbenos a <Contact />.</p>

      <h2>7. Disponibilidad y responsabilidad</h2>
      <p>Trabajamos para que ComicKlu funcione siempre, pero puede haber interrupciones, sobre todo en los servicios de IA de terceros. En la medida que permita la ley, el servicio se ofrece «tal cual» y nuestra responsabilidad se limita a lo que hayas pagado en los últimos 12 meses. Nada de esto limita los derechos que te reconoce la ley de protección al consumidor.</p>

      <h2>8. Baja</h2>
      <p>Puedes borrar tu cuenta en cualquier momento desde Cuenta. Si tienes una suscripción activa, la cancelamos al borrar la cuenta.</p>

      <h2>9. App Store</h2>
      <p>Si usas la app de iOS, estos términos son entre tú y {owner}, no Apple. Apple no es responsable del servicio ni de su soporte y no tiene obligación de mantenimiento. Apple y sus filiales son terceros beneficiarios de estos términos y pueden hacerlos valer. En caso de discrepancia, prevalece el Contrato de licencia de usuario final estándar de Apple en lo que se refiere al uso de la app.</p>

      <h2>10. Ley aplicable y cambios</h2>
      <p>Se aplican las leyes de México, sin perjuicio de los derechos irrenunciables que te otorgue la ley de tu país de residencia. Podemos actualizar estos términos; si el cambio es importante te pediremos aceptarlos de nuevo.</p>
    </Doc>
  );
}

export function Normas() {
  return (
    <Doc title="Normas de la comunidad">
      <p>ComicKlu es para crear historias que cualquiera pueda disfrutar. Estas normas se aplican a todo lo que generas, subes, publicas o comentas, también a lo que envías a la IA.</p>
      <h2>No está permitido</h2>
      <ul>
        <li>Cualquier contenido sexual que involucre a menores o personajes que lo parezcan. Lo denunciamos a las autoridades.</li>
        <li>Contenido sexual explícito o pornográfico.</li>
        <li>Desnudos, imágenes íntimas o «deepfakes» de personas reales, o usar fotos de alguien sin su permiso.</li>
        <li>Discurso de odio, insultos o deshumanización por origen, religión, género, orientación, discapacidad u otra condición.</li>
        <li>Acoso, amenazas, humillar a personas reales o publicar sus datos personales.</li>
        <li>Promover el terrorismo, la violencia real, las autolesiones o actividades ilegales.</li>
        <li>Violencia extremadamente gráfica sin contexto narrativo.</li>
        <li>Infringir derechos de autor o marcas de otros, o hacerte pasar por otra persona.</li>
        <li>Spam, estafas o enlaces maliciosos.</li>
      </ul>
      <p>Las historias pueden tratar temas adultos con moderación (por ejemplo, conflicto, peligro o referencias al alcohol en un contexto narrativo), pero no deben presentarlos de forma gráfica ni dirigirlos a menores.</p>
      <h2>Cómo lo aplicamos</h2>
      <ul>
        <li>Un filtro automático rechaza peticiones y publicaciones con contenido prohibido.</li>
        <li>Puedes <b>denunciar</b> cualquier cómic o creador con el botón «Denunciar» y <b>bloquear</b> a quien quieras: dejarás de ver su contenido y no podrá interactuar contigo. Gestionas tus bloqueos en Cuenta.</li>
        <li>Revisamos las denuncias en un máximo de 24 horas. Si un cómic recibe varias denuncias, se oculta de Explorar hasta revisarlo.</li>
        <li>Podemos retirar contenido y suspender cuentas. Las infracciones graves (como las relacionadas con menores) suponen la suspensión inmediata.</li>
      </ul>
      <p>¿Dudas o un caso urgente? Escríbenos a <Contact />.</p>
    </Doc>
  );
}

export function Soporte() {
  const { owner, address, email } = useLegalInfo();
  return (
    <Doc title="Soporte y contacto">
      <p>¿Necesitas ayuda con tu cuenta, un cobro, una denuncia o tus datos personales?</p>
      {email ? (
        <p className="text-lg">Escríbenos a <a className="font-bold underline" href={`mailto:${email}`}>{email}</a>. Respondemos en un máximo de 2 días hábiles (24 horas para denuncias).</p>
      ) : (
        <p className="text-lg">Escríbenos desde <Link href="/opiniones" className="font-bold underline">Opiniones</Link> o usa «Denunciar» en el contenido.</p>
      )}
      <p>Responsable: {owner}{address ? `, ${address}` : ""}.</p>
      <h2>Atajos</h2>
      <ul>
        <li>Cancelar la suscripción: Cuenta → Administrar suscripción.</li>
        <li>Descargar tus datos: Cuenta → Mis datos.</li>
        <li>Borrar tu cuenta: Cuenta → Borrar mi cuenta.</li>
        <li>Recuperar la contraseña: <Link href="/olvide" className="underline">¿Olvidaste tu contraseña?</Link></li>
      </ul>
    </Doc>
  );
}
