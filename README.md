# Scout

Toute sa recherche d'emploi dans un seul onglet, quel que soit le métier : les offres qui correspondent vraiment, expliquées, ce que son marché demande, un CV prêt pour les ATS et le suivi des candidatures. Calme, transparent, gratuit, multi-utilisateurs.

Scout complète LinkedIn, Indeed ou Welcome to the Jungle sans les remplacer : ces plateformes n'offrent pas d'accès légal et gratuit à leurs annonces. Scout ne voit donc qu'une partie du marché.

**Démo, sans compte : [scout-tibow.vercel.app/demo](https://scout-tibow.vercel.app/demo)** (profil fictif, offres réelles, exactement le site).

La spécification complète, source de vérité produit et technique, est dans [SPEC.md](SPEC.md).

## Ce que fait Scout

- **Inscription en langage naturel** : quelques phrases, et un CV en option, deviennent des critères modifiables (métier, intitulés équivalents FR/EN, passerelles, zone, contrats, expérience). « Explorer d'autres métiers » propose des métiers voisins à partir de ce qu'on aime, avec le nombre d'offres ouvertes aux débutants. Connexion Google ou code par email. Le nom et les coordonnées sont retirés du CV avant tout envoi à l'IA.
- **Collecte légale et large** : API et flux publics de 11 ATS (Greenhouse, Lever, Ashby, SmartRecruiters, Workable, Recruitee, Teamtailor, Personio, Polymer, DigitalRecruiters, Welcome Kit), sites carrière propres (fiche schema.org `JobPosting`, ou la page elle-même, et les listes plus fines du plan du site quand la liste principale est coupée), moteurs Adzuna et Jooble. Les extraits des moteurs sont complétés par l'annonce entière, revérifiés tous les 3 jours (offres fermées archivées), et fusionnés avec la page de l'employeur quand c'est la même annonce. Le connecteur Workday existe aussi, mais Workday refuse les lectures automatiques depuis le 15 novembre 2026.
- **L'IA lit, les règles trient** (depuis le 6 décembre 2026) :
  1. des **portes** fixes écartent d'abord ce qui sort de la recherche : zone, contrat, expérience, intitulé trop éloigné du métier, formations ;
  2. l'**IA lit chaque offre restante une seule fois, pour tout le monde**, et n'y relève que des faits : métier réel d'après les missions, niveau, années demandées, prérequis, secteur. Elle ne sait rien de la personne. Une citation introuvable dans l'annonce est jetée ;
  3. des **règles écrites** comparent ces faits à la recherche de chacun et donnent le niveau (Coup de cœur, Solide, Tremplin, Écartée) avec sa raison. Même offre, même recherche : même résultat.

  Avant de basculer, les deux méthodes ont été comparées sur 722 offres déjà jugées par l'IA : 69 % de verdicts identiques, 74 % d'accord sur garder ou écarter (`npm run compare`). Seule exception aujourd'hui : une offre ajoutée à la main est encore jugée par l'IA, avec les mêmes portes.
- **Offres** : sélection expliquée, offres écartées avec leur raison, et dans le détail « Ce que l'annonce ne dit pas » (republiée, en ligne depuis longtemps, compétences seulement souhaitées) et un kit de candidature (message au recruteur, lettre).
- **Mon marché** : ce que demandent vraiment les offres du métier, compté par des règles dans les textes complets, jamais estimé par l'IA. Les compétences les plus citées face au CV (« 9/12 »), l'expérience réellement demandée, les salaires affichés, qui recrute, et l'évolution semaine après semaine.
- **Mon CV** : test ATS sur 100 selon une grille transparente, lecture recruteur, lignes à renforcer, comparaison à une offre.
- **Suivi** : ce qu'il y a à faire maintenant (entretien à préparer, relance à copier), la semaine en trois chiffres, et les candidatures en liste triée par urgence ou en colonnes.
- **Email quotidien** des coups de cœur, **offres trouvées ailleurs** ajoutées par lien ou texte, **espace admin** (santé des sources, utilisateurs et dernière visite, chiffres agrégés).

## Fiabilité

Tout ce que Scout affiche doit pouvoir être vérifié dans les offres elles-mêmes.

- **Jamais d'information inventée** : chaque fait vient d'un détecteur déterministe ou d'une citation de l'offre vérifiée mot pour mot. Sans source, Scout ne dit rien.
- **Un chiffre de marché est un comptage** : une même annonce compte une fois, seuls les textes complets comptent, les salaires sont bruts et sans gratification de stage, « dans ton CV » veut dire écrit mot pour mot dans le CV, et une évolution n'est montrée qu'entre deux photos comptées de la même façon.
- **Les mêmes règles pour tous les métiers** : une suite de tests rejoue des profils fictifs (monteur vidéo, graphiste, product manager, développeur, infirmier, comptable, commercial) sur leurs pièges : homonymes, intitulés partiels, abréviations, formations, outils du CV. Chaque piège rencontré y est ajouté.
- **Mesurée, pas supposée** : chacun peut signaler une information fausse dans une offre, et l'admin contrôle le tri au hasard, offre par offre, avec le taux d'accord. Un petit marché le dit, chiffres à l'appui.
- **Si l'IA est indisponible**, Scout le dit et réessaie, jamais de résultat approximatif. Le mode simulé du LLM sert uniquement aux tests.

## Architecture

```
GitHub Actions (3 fois par jour) ──► collecte ──► lecture IA ──► tri ──► marché ──► email ──► démo
   ATS · sites carrière · moteurs        │        (aussi chaque heure)
                                         ▼
                              Supabase Postgres  ◄──  Next.js sur Vercel (Paris)
                     offres, entreprises (partagées)    tri à la demande après un
                     profils, scores, suivi (RLS)       changement de recherche
```

| Dossier | Rôle |
|---|---|
| `src/lib/collect` | Connecteurs, normalisation, dédoublonnage, complétion et revérification des offres |
| `src/lib/domain` | Critères (zod), géographie, détecteurs (contrat, expérience, salaire, télétravail) |
| `src/lib/scoring` | Portes, pertinence des intitulés, lecture des faits par l'IA (`facts.ts`), règles de tri (`rules.ts`), garde-fous |
| `src/lib/market` | Comptage du marché, photos quotidiennes, conseils construits à partir des chiffres |
| `src/lib/cv` | Grille ATS et lecture recruteur |
| `src/lib/llm` | Sources d'IA gratuites essayées dans l'ordre (Groq, modèle ouvert local), file d'attente au rythme des quotas |
| `src/lib/privacy` | Retrait des données personnelles avant tout appel au LLM |
| `supabase/migrations` | Schéma, index et politiques row-level security |
| `tests` | Tests unitaires, non-régression multi-métiers, comptage du marché |

Choix notables :
- **Gratuit à 100 %** : Vercel Hobby, Supabase Free, Groq (plan gratuit sans carte), un modèle ouvert lancé dans GitHub Actions, GitHub Actions (repo public), logo.dev, Gmail pour les emails.
- **Tri en tranches de moins de 52 s**, pour tenir dans la limite Vercel Hobby ; après une collecte, le robot trie pour tout le monde.
- **Logs de collecte agrégés par source**, sans aucune donnée d'utilisateur : le repo et ses logs CI sont publics.

## Installation

```bash
npm install
cp .env.local.example .env.local   # puis remplir, voir ci-dessous
npm run db:migrate                 # applique supabase/migrations
npm run dev
```

**Supabase**
- Crée un projet (région Paris).
- Récupère l'URL, la clé publique et la clé secrète dans *Project Settings → API Keys*.
- Récupère l'URI du *Session pooler* pour `SUPABASE_DB_URL` : elle sert uniquement en local, pour les migrations.
- Dans *Authentication → URL Configuration*, ajoute `http://localhost:3000/**` et l'URL Vercel aux Redirect URLs.
- Pour le code par email, configure un SMTP personnalisé (Gmail et mot de passe d'application).

**Google OAuth**
- Dans Google Cloud Console, crée un client « Web application ».
- Origine : `http://localhost:3000`, plus l'URL Vercel.
- Redirect URI : `https://<ref-projet>.supabase.co/auth/v1/callback`.
- Colle l'ID et le secret dans Supabase, sous *Authentication → Providers → Google*.

**IA**
- Groq : crée une clé gratuite (sans carte) sur console.groq.com, dans `GROQ_API_KEY`.
- Modèle local (facultatif) : installe Ollama, lance `ollama pull qwen2.5:3b-instruct`, puis `OLLAMA_URL=http://127.0.0.1:11434`. Le passage planifié l'utilise en secours.
- L'API gratuite de Mistral a pris fin en novembre 2026 ; `MISTRAL_API_KEY` reste possible avec une clé payante.

**Autres variables** (voir `.env.local.example`)
- `ADMIN_EMAIL` : l'adresse qui accède à la page Admin. `INVITED_EMAILS` et `OPEN_SIGNUP_LIMIT` (10 par défaut) règlent qui peut entrer.
- `ADZUNA_APP_ID`, `ADZUNA_APP_KEY`, `JOOBLE_API_KEY` : moteurs de recherche (clés gratuites).
- `GITHUB_DISPATCH_TOKEN` : jeton limité à ce repo (« Actions: write ») pour lancer une collecte depuis le site.
- `GMAIL_USER`, `GMAIL_APP_PASSWORD` : email quotidien et alertes.
- Les mêmes clés vont dans Vercel et dans les secrets GitHub ; jamais dans le code.

## Scripts

| Commande | Effet |
|---|---|
| `npm run collect` | Une passe de collecte complète (comptes agrégés en sortie) |
| `npm run discover` | Agrandit l'annuaire de pages carrière |
| `npm run facts` | Lit les nouvelles offres avec l'IA, une fois pour tous |
| `npm run score:all` | Trie les nouvelles offres pour chaque profil, par règles |
| `npm run compare` | Compare le tri par règles aux anciens jugements de l'IA |
| `npm run market` | Calcule la photo du jour du marché de chaque profil |
| `npm run digest` | Envoie l'email des coups de cœur |
| `npm run demo:seed` | Prépare le profil de démonstration |
| `npm run alert` | Prévient l'admin par email quand le robot échoue |
| `npm run brand` | Régénère le logo, les icônes et l'image de partage |
| `npm run dry-run` | Collecte réelle et portes en mémoire, sans base, pour contrôler la qualité |
| `npm test` | Tests unitaires et de non-régression (sans réseau ni LLM) |
| `npm run test:llm` | Cas complets avec prompts (nécessite `MISTRAL_API_KEY`, une clé payante) |

## Confidentialité

- **Le CV n'est pas conservé.** Il est lu dans le navigateur ; avant toute analyse, son texte est débarrassé du nom, de l'email, du téléphone, des liens et de l'adresse. Seuls un résumé, la liste des compétences qu'il cite et les analyses sont gardés, et chacun peut les supprimer.
- **Les données privées sont isolées par la base elle-même** (row-level security) : profil, scores, actions et suivi.
- **Les clés** sont uniquement en variables d'environnement ; l'historique du dépôt a été contrôlé avec gitleaks le 22 décembre 2026 : aucune vraie clé (une seule alerte, un identifiant inventé dans un test). Aucune donnée personnelle dans le code, les tests ou les logs.
