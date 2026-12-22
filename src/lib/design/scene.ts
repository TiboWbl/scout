// Which drawing stands above an offer: chosen from what the company does, then from the title. Few offers
// have a photo (one in nine) and many of those carry text: every card gets a drawing in the company's
// colour instead, so none looks empty.

export const SCENES = ["sign", "team", "idea", "health", "learn", "bank", "ident", "food", "net", "data", "travel", "design", "shop", "transport", "energy", "home", "media", "sport", "game", "factory", "talk"] as const;
export type Scene = (typeof SCENES)[number];

const fold = (s: string) => s.toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/[’]/g, "'");

// In order: the first that matches wins, the most telling activities first ("assurance santé" is health,
// a consulting firm that works for banks is a consulting firm).
const RULES: [Scene, RegExp][] = [
  ["team", /\b(cabinet|esn|consulting|conseil (en|et|pour|international)|audit|recrutement de consultants|ressources humaines|interim|services numeriques specialisee)\b/],
  ["game", /\b(jeux? video|video ?games?|gaming|jeux|paris sportifs)\b/],
  ["sport", /\b(sports?|sportifs?|sportives?|sporting|fitness|football|handball|velos?|outdoor|running)\b/],
  ["learn", /\b(enfants?|scolaires?|(?<!machine |deep )learning|education|educatives?|ecoles?|etudiants?|apprentissage|formations?|creches?|universite|auto-ecole)\b/],
  ["health", /\b(sante|medecins?|cardiologue|dentaire|aide a domicile|assistant(\(e\))? de vie|auxiliaire de vie|medica(l|le|les|ux|ments?)|pharma\w*|cliniques?|hopita(l|ux)|soins|infirmiers?|patients?|biotech|health(care)?|veterinaires?)\b/],
  ["sign", /\b(signatures?|juridiques?|legal|avocats?|notaires?|contrats)\b/],
  ["ident", /\b(identite numerique|identifiants?|authenticate|cyber\w*|securite|securises?|fraude|defense|surveillance)\b/],
  ["bank", /\b(banques?|bancaires?|paiements?|payment|financ\w+|fintech|assurances?|assureur|comptab\w+|comptable|investissement|epargne|credit|cashback|crypto)\b/],
  ["food", /\b(alimentaires?|agroalimentaire|restaurants?|restauration|confiserie|boissons?|food|cuisine|boulangerie|patisserie|vins?|chocolat|epicerie)\b/],
  ["travel", /\b(hotels?|hoteliers?|voyages?|tourisme|travel|locations? courtes?|sejours?|train|billets?|hospitality)\b/],
  ["energy", /\b(energies?|energy|electricite|electriques?|solaires?|solar|carbone|climat|environnement|eau|dechets|agricul\w+)\b/],
  ["transport", /\b(transports?|logistique|livraisons?|mobilite|automobiles?|vehicules?|cars?|supply chain|aeronautique|ferroviaire|aviation|maritime)\b/],
  ["home", /\b(immobili\w+|construction|batiment|btp|logements?|maison (pour|et)|equipement maison|meubles|architecture|fenetres|bricolage|travaux)\b/],
  ["shop", /\b(mode|retail|e-?commerce|commerce|magasins?|marketplace|luxe|cosmetiques?|beaute|maroquinerie|vetements|distribution|boutiques?|fashion|vendeu(r|se)s?|conseill(er|ere) de vente|stock|consommateurs?|collections)\b/],
  ["design", /\b(design|branding|graphi\w+|creative|identite visuelle|ux|ui|illustration|motion)\b/],
  ["media", /\b(medias?|presse|editor\w+|edition|livres?|video|television|tv|films?|cinema|musique|audio\w*|podcasts?|contenus?|publicit\w+|broadcast|journal\w*|studio|streaming)\b/],
  ["talk", /\b(reseau social|sociale|messagerie|telecom|communication|telephonie|evenement\w*|marketing|crm|relation client|commercial(e|es)?|sales|account (executive|manager))\b/],
  ["net", /\b(ia|ai|intelligence artificielle|llm|agents|cloud|infrastructures?|quantiques?|reseaux?|devops|plateformes? technique)\b/],
  ["data", /\b(data|donnees|analytics|analyse|bi|statistiques?|serveurs?|hebergement)\b/],
  ["factory", /\b(industri\w+|usine|fabrication|production|chimi\w+|ingenierie|mecanique|maintenance|manufacturing)\b/],
  ["team", /\b(rh|hr|services? publics?|emploi|entreprises variees|talents?|organisations?|associations?)\b/],
];

export function sceneFor(product: string | null | undefined, title: string): Scene {
  for (const text of [product, title]) {
    if (!text) continue;
    const t = fold(text);
    const hit = RULES.find(([, re]) => re.test(t));
    if (hit) return hit[0];
  }
  return "idea";
}
