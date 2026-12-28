# Relire le guide RWF

Depuis la racine du dépôt, lancez `node site/review/build.mjs` puis ouvrez
`build/relecture.html` dans un navigateur. Le fichier contient les deux langues,
les extraits du dépôt et les treize décisions d’architecture. La lecture fonctionne
hors ligne, sans serveur ni installation de paquets. Seuls les liens externes,
comme la démo de Journal, demandent une connexion.

## Comparer sur une page

Pour l’essai sur **Fragments HTMX**, ouvrez `build/relecture.html#htmx`.
**Réseau** suit un commentaire dans deux onglets de Journal. **Typage** explique
pourquoi une même URL accepte deux types de réponse. Les deux textes se lisent
à côté de **Original**. **Anciennes versions** retrouve **Atelier** et
**Conception**. Les cinq choix sont distincts et les sauvegardes antérieures
restent valides. Une note concerne l’ensemble du chapitre.

Pour un premier essai, ouvrez **Autorisations**. Dans **Atelier**, vous jouez le
rôle de deux lecteurs devant le même commentaire. Dans **Conception**, vous
examinez ce qui risque de se passer entre l’affichage du bouton et la suppression
en base. Le même extrait de SQL permet de vérifier les deux explications.

- **Comparer** affiche **Atelier**, **Conception** et **Original** côte à côte.
  Chaque colonne a son propre bouton **Choisir**. En lecture pleine largeur,
  y compris sur téléphone, **Garder l’original** reste accessible depuis les
  deux propositions. Ce choix compte comme une page relue.
- **Choisir** retient la version de la page pour les deux langues. **FR / EN**
  change la langue de lecture. Le sommaire de l’accueil reflète la sélection.
- **ADR** ouvre les décisions. Celles qui concernent la page apparaissent en
  premier. Chaque résumé donne accès au texte original et aux autres chapitres
  concernés.
- **Note** conserve une remarque par page. Le filtre à côté de la recherche
  limite la navigation aux pages encore à décider.

## Conserver son travail

Le navigateur enregistre les choix et les notes sur l’appareil, sous réserve
que le stockage local soit disponible. Avant de déplacer le fichier, de changer
de navigateur ou de remplacer les propositions, utilisez **Exporter → Sauvegarder**.
Le fichier `relecture-rwf.json` se rouvre par **Exporter → Importer**. Il contient
les choix et les notes, sans copie des textes.

**Télécharger le guide bilingue** produit un `guide.json` complet, sans notes.
Les pages laissées en attente gardent le texte actuel. Pour vérifier ce fichier
avant toute décision de publication, passez son chemin en deuxième argument
à la construction du site.

```sh
tmp=$(mktemp -d)
bash site/build.sh "$tmp/dist" /chemin/vers/guide.json
bash site/check.sh "$tmp/dist"
```

Le guide du dépôt reste inchangé tant que vous ne remplacez pas
[`site/guide.json`](../guide.json) par l’export retenu.

## Modifier les propositions

Chaque fichier de [chapters](chapters) contient les versions `atelier` et
`conception`. Chaque paire donne l’anglais puis le français. Le paragraphe
`lead` précède l’extrait, `detail` le suit. Le guide existant fournit les
extraits, les ancres et les libellés courts de navigation. Le fichier
[`guide.json`](chapters/guide.json) de ce dossier ne contient que les deux
ouvertures. Les liens entre pages et ADR viennent de [decisions.json](decisions.json).

Dans [htmx.json](chapters/htmx.json), `reseau` et `typage` indiquent leurs propres
extraits avec `file` et `lines`. Leurs étapes peuvent donc différer de celles
du guide actuel. L’export reprend les extraits de la version choisie.

Relancez la construction du fichier HTML après une modification.
`node site/review/build.mjs --guide atelier` et
`node site/review/build.mjs --guide conception` produisent chacun une édition
entière sur la sortie standard. `bash tests/guide-review.sh` vérifie la lecture
dans Chromium et la construction du site à partir d’une sélection mixte.

## Repères de rédaction

Le projet suivi au fil des pages s’inspire du [guide de Rails](https://guides.rubyonrails.org/getting_started.html)
et du [premier projet Django](https://docs.djangoproject.com/en/5.2/intro/tutorial01/).
Pour expliquer qui prend une décision et ce qu’elle coûte, les modèles sont
les [principes de Django](https://docs.djangoproject.com/en/5.2/misc/design-philosophies/)
et les [contextes de Phoenix](https://phoenix.hexdocs.pm/contexts.html).
L’ouverture de [Learning React chez O’Reilly](https://www.oreilly.com/library/view/learning-react-2nd/9781492051718/ch01.html)
donne un exemple de dialogue avec les objections du lecteur. Les explications
propres à RWF s’appuient sur [ses ADR](../../docs/adr), le code et les tests.
