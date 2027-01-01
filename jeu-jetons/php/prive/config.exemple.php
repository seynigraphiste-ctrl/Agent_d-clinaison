<?php
// Copie ce fichier sous le nom config.php, puis remplis-le. Ne le partage avec personne.
return [
  // Base MySQL : espace client OVH > Web Cloud > Hébergements > Bases de données
  'db_serveur' => 'xxxxx.mysql.db',
  'db_nom' => '',
  'db_utilisateur' => '',
  'db_mot_de_passe' => '',

  // Mot de passe de la page /admin : 12 caractères au minimum, différent des autres
  'admin_mot_de_passe' => '',

  // Essai privé : seuls ces numéros peuvent jouer, et leur code s'affiche dans l'admin
  'numeros_essai' => ['771234567'],

  // SMS OVH, facultatif. Les SMS Orange se règlent dans la page admin, ainsi que l'ouverture au public.
  'sms_compte' => '',        // exemple : sms-ab12345-1
  'sms_utilisateur' => '',
  'sms_mot_de_passe' => '',
  'sms_expediteur' => '',    // nom d'expéditeur validé par OVH
];
