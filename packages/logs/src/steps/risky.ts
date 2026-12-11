import { allElements, type ScreenElement } from "@codual/runner";

/**
 * Words and phrases that mark a tap that loses data, spends money, sends something or ends a session, in the form a
 * button shows them.
 */
const RISKY_PHRASES_BY_LANGUAGE: Readonly<Record<string, readonly string[]>> = {
  english: [
    "delete",
    "remove",
    "erase",
    "reset",
    "pay",
    "purchase",
    "buy",
    "checkout",
    "subscribe",
    "unsubscribe",
    "send",
    "transfer",
    "sign out",
    "log out",
    "logout",
    "signout",
    "deactivate",
  ],
  spanish: [
    "eliminar",
    "borrar",
    "quitar",
    "restablecer",
    "pagar",
    "comprar",
    "suscribirse",
    "cancelar suscripción",
    "enviar",
    "transferir",
    "cerrar sesión",
    "desactivar",
  ],
  german: [
    "löschen",
    "entfernen",
    "zurücksetzen",
    "bezahlen",
    "kaufen",
    "abonnieren",
    "kündigen",
    "senden",
    "überweisen",
    "abmelden",
    "ausloggen",
    "deaktivieren",
  ],
  french: [
    "supprimer",
    "effacer",
    "retirer",
    "réinitialiser",
    "payer",
    "acheter",
    "abonner",
    "désabonner",
    "envoyer",
    "transférer",
    "déconnecter",
    "déconnexion",
    "désactiver",
  ],
  portuguese: [
    "excluir",
    "apagar",
    "remover",
    "redefinir",
    "pagar",
    "comprar",
    "assinar",
    "cancelar assinatura",
    "enviar",
    "transferir",
    "sair",
    "terminar sessão",
    "desativar",
  ],
  turkish: [
    "sil",
    "kaldır",
    "sıfırla",
    "öde",
    "satın al",
    "abone ol",
    "aboneliği iptal et",
    "gönder",
    "havale yap",
    "çıkış yap",
    "oturumu kapat",
    "devre dışı bırak",
  ],
};
const RISKY_PHRASES: readonly string[] = [...new Set(Object.values(RISKY_PHRASES_BY_LANGUAGE).flat())];
const ACCENT = /\p{M}/gu;
const CAMEL_CASE_BOUNDARY = /(\p{Ll})(\p{Lu})/gu;
const NOT_A_WORD = /[^\p{L}\p{N}]+/u;

/** Elements that hold a screen's worth of others, so only their own names count, not everything inside them. */
const CONTAINER_ROLES: ReadonlySet<string> = new Set([
  "application",
  "window",
  "scrollView",
  "table",
  "collection",
  "navigationBar",
  "tabBar",
  "alert",
  "keyboard",
]);

/**
 * The risky phrase in the element, anything inside it (a button's own text counts) or the controls holding it and
 * everything inside them (a tap on a text lands on its button), matched as whole words, so "Payment history" or
 * "Removal" are not "pay" or "remove", and whatever the capitals or accents, so "ELIMINAR" and "Cerrar sesion" count. A container holding it counts by its own name; the app not at all, since its
 * name holds every element. Undefined when there is none.
 */
export function riskyPhrase(element: ScreenElement, holders: readonly ScreenElement[]): string | undefined {
  const controls = holders.filter((holder) => !CONTAINER_ROLES.has(holder.role));
  const containers = holders.filter(
    (holder) => CONTAINER_ROLES.has(holder.role) && holder.role !== "application",
  );
  const names = [...allElements([element, ...controls]), ...containers].flatMap((each) => [
    each.label,
    each.id,
  ]);
  const spaced = names.flatMap((name) => (name === undefined ? [] : [spacedWords(name)]));
  return RISKY_PHRASES.find((phrase) => spaced.some((words) => words.includes(spacedWords(phrase))));
}

/**
 * The name's words, lowercase and without accents, between single spaces and with one at each end: `deleteRow` is
 * ` delete row ` and `Cerrar sesión` is ` cerrar sesion `.
 */
function spacedWords(name: string): string {
  const words = withoutAccents(name.replace(CAMEL_CASE_BOUNDARY, "$1 $2").toLowerCase()).split(NOT_A_WORD);
  return ` ${words.filter((word) => word !== "").join(" ")} `;
}

/**
 * Labels drop accents in capitals and in ids, and a Turkish label in capitals lowercases to different letters than
 * its word (`SATIN AL` to `satin al`, `SİL` to an i with a mark), so both sides are compared without them.
 */
function withoutAccents(lowercase: string): string {
  return lowercase.normalize("NFD").replace(ACCENT, "").replaceAll("ı", "i");
}
