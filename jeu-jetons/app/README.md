# Jeton Rapide

Version Node.js, pour un VPS ou cPanel. **Pour l'hébergement web OVH, utilise `../jeton-rapide-ovh.zip`** (version PHP + MySQL du dossier `../php`, même interface).

Jeu de quiz gratuit. 1 jeton = 50 000 FCFA. Budget de départ : 500 000 FCFA, 5 étoiles par jeton, 1 étoile par partie sans faute (une par jour au maximum), 3 parties par jour. Les retraits Wave et Orange Money sont payés à la main par l'admin.

## Essayer sur un ordinateur

Il faut Node.js 22.13 ou plus récent. Les codes SMS s'affichent dans le terminal.

```bash
DEV=1 ADMIN_PASSWORD='choisis-un-long-mot-de-passe' npm start
```

Jeu : http://localhost:3000, admin : http://localhost:3000/admin. Tests : `npm test`.

## Mettre en ligne avec cPanel (Setup Node.js App)

1. Dans le gestionnaire de fichiers, crée le dossier `jeton-rapide` **à côté** de `public_html`, pas dedans. Envoie le zip et décompresse-le dans ce dossier.
2. « Setup Node.js App » → « Create Application » :
   - Node.js version : 22.13 ou plus récent
   - Application mode : Production
   - Application root : `jeton-rapide`
   - Application URL : `iconecreation.com/Jetonrapide`
   - Application startup file : `server.js`
3. Ajoute les variables, enregistre, puis « Restart ». « Run NPM Install » est inutile.

| Variable | Valeur |
|---|---|
| `ADMIN_PASSWORD` | 12 caractères minimum |
| `BASE_PATH` | `/Jetonrapide` |
| `TEST_PHONES` | Numéros autorisés pendant l'essai, séparés par des virgules |
| `SMS_URL`, `SMS_TOKEN` | À remplir pour ouvrir au public (adapter la fonction `sms` de `server.js` au fournisseur) |
| `DB_FILE` | Facultatif : chemin de la base (`jeu.db` dans le dossier du jeu par défaut) |
| `TRUST_PROXY` | `1` si l'adresse affichée en bas de l'admin n'est pas la tienne. Si elle reste fausse, retire la variable. |

Le jeu est à `https://iconecreation.com/Jetonrapide` et l'admin à `https://iconecreation.com/Jetonrapide/admin`. Le site doit être en HTTPS.

Ne jamais mettre `DEV=1` en ligne. Pour une mise à jour, remplace les fichiers du zip sans toucher à `jeu.db`, puis « Restart ». Sauvegarde `jeu.db`, `jeu.db-wal` et `jeu.db-shm` tous les jours.

## Avant d'ouvrir au public

- Faire valider le règlement, l'autorisation du jeu et la protection des données (CDP au Sénégal) par un juriste.
- Avoir le budget des gains disponible.
- Faire relire les 314 questions de `questions.json`, puis en ajouter régulièrement (formulaire dans l'admin).
- Vérifier l'identité d'un gagnant avant de payer : un numéro par compte n'empêche pas une personne d'avoir plusieurs SIM, ni un robot de jouer.
