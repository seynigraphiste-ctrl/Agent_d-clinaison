# Jeton Rapide

Jeu de quiz gratuit. 1 jeton = 50 000 FCFA. Budget de départ : 500 000 FCFA, 5 étoiles par jeton (à ce tarif, une seule bonne réponse suffit pour un jeton et une partie parfaite épuise le budget), 3 parties par jour. Les retraits Wave et Orange Money sont payés à la main par l'admin.

## Essayer sur un ordinateur

Il faut Node.js 22.13 ou plus récent. Les codes SMS s'affichent dans le terminal.

```bash
DEV=1 ADMIN_PASSWORD='choisis-un-long-mot-de-passe' npm start
```

Jeu : http://localhost:3000, admin : http://localhost:3000/admin. Tests : `npm test`.

## Mettre en ligne

Hébergeur avec HTTPS, disque persistant et **une seule instance** du serveur. Variables :

| Variable | Rôle |
|---|---|
| `ADMIN_PASSWORD` | 12 caractères minimum |
| `SMS_URL`, `SMS_TOKEN` | Accès au fournisseur SMS (adapter la fonction `sms` de `server.js` à son format) |
| `DB_FILE` | Chemin de la base sur le disque persistant |
| `TRUST_PROXY` | `1` seulement si le serveur est derrière exactement un proxy |

Ne jamais mettre `DEV=1` en ligne. Sauvegarder la base tous les jours.

## Avant d'ouvrir au public

- Faire valider le règlement, l'autorisation du jeu et la protection des données (CDP au Sénégal) par un juriste.
- Avoir le budget des gains disponible.
- Faire relire les 314 questions de `questions.json`, puis en ajouter régulièrement (formulaire dans l'admin).
- Vérifier l'identité d'un gagnant avant de payer : un numéro par compte n'empêche pas une personne d'avoir plusieurs SIM, ni un robot de jouer.
