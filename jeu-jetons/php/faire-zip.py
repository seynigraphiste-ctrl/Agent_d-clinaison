"""Assemble jeton-rapide-ovh.zip : un dossier Jetonrapide prêt à envoyer dans www."""
import zipfile, pathlib
ici = pathlib.Path(__file__).parent; app = ici.parent / 'app'
with zipfile.ZipFile(ici.parent / 'jeton-rapide-ovh.zip', 'w', zipfile.ZIP_DEFLATED) as z:
    for f in ['index.php', '.htaccess', 'prive/.htaccess', 'prive/config.exemple.php', 'INSTALLATION.txt']: z.write(ici / f, 'Jetonrapide/' + f.replace('INSTALLATION', 'prive/INSTALLATION'))
    for f in ['style.css', 'app.js', 'admin.js', 'roue.js', 'scene.js']: z.write(app / 'public' / f, 'Jetonrapide/' + f)
    for f in ['index.html', 'admin.html']: z.write(app / 'public' / f, 'Jetonrapide/prive/' + f)
    z.write(ici / 'installer.js', 'Jetonrapide/installer.js'); z.write(ici / 'installer.html', 'Jetonrapide/prive/installer.html')
    z.write(app / 'questions.json', 'Jetonrapide/prive/questions.json')
