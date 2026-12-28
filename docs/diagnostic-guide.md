# Pourquoi les variantes du guide RWF se lisent mal

Dans Journal, on envoie un commentaire, le serveur répond sans contenu et le commentaire apparaît quand même. Voilà une bonne raison de lire la page sur HTMX. Ma [version « Conception »](../site/review/chapters/htmx.json) commence par demander au lecteur d’imaginer ce qui se passerait si une API renvoyait du JSON. Il lui manque encore une information pour comprendre l’intérêt de cette hypothèse. Qui, dans cette page, attend du HTML ?

## Ce que j’ai imposé aux auteurs

J’ai réparti les chapitres entre plusieurs agents en fixant d’avance l’ordre des exemples et la place des explications. Le [générateur](../site/review/build.mjs) exige un texte avant et après chaque extrait, ainsi que des conseils pour chaque chapitre. Les deux variantes [héritent des mêmes extraits](../site/review/edition.mjs). Même un auteur qui trouve un meilleur exemple doit se débrouiller avec celui qu’on lui donne.

Sur les 27 chapitres français de la copie de relecture examinée, hors accueil et code, j’ai compté environ 3 000 mots dans l’original, 7 300 dans « Atelier » et 8 000 dans « Conception ». Dans cette dernière version, 18 chapitres posent une question dès le titre ou l’introduction. Ces chiffres donnent une idée du rythme répétitif. Pour juger de l’utilité des ajouts, il faut regarder ce qu’ils permettent de comprendre.

### Pagination

L’[original](../site/guide.json) dit « La onzième ligne détermine si un lien vers la suite doit apparaître. » J’ai écrit « Le lien “Next” fait une promesse modeste. » Dans [l’autre variante](../site/review/chapters/pagination.json), j’ai ajouté « Les haricots sont toujours là. » La plaisanterie renvoie au titre d’un article de démonstration. Elle arrive précisément là où il faudrait expliquer ce que le rechargement vient de vérifier.

Je garderais la phrase de l’original. Si le lecteur découvre cette technique, deux phrases avant elle suffisent.

> Avec `LIMIT 10`, PostgreSQL renvoie dix articles aussi bien quand il en reste dix que lorsqu’il en reste cent. Journal en demande donc onze. La onzième ligne détermine si un lien vers la suite doit apparaître.

```rust
let more = rows.len() > 10;
rows.truncate(10);
```

> Si vous inversez ces deux lignes, le lien « Next » disparaît de toutes les pages.

On peut maintenant prédire le résultat d’une modification du [code du fil](../examples/journal/components/feed.rt#L128-L142). La question du rechargement mérite son propre exemple, avec les deux adresses visibles côte à côte.

### HTMX

Le texte décrit `hx-get` et `hx-select`. L’extrait affiché commence dans [le fichier qui produit le formulaire](../examples/journal/routes/article/%5Bslug%5D/comments/get.rt#L10-L25). On y voit le POST, alors que le GET se trouve dans [la vue de l’article](../examples/journal/routes/article/%5Bslug%5D/get.rt#L93-L98). La validation des numéros de ligne réussit malgré ce décalage.

Voici comment j’essaierais de raconter la séquence. Les extraits sont réduits aux attributs utiles.

> **Pourquoi le commentaire apparaît après une réponse vide**
>
> Connectez-vous à Journal et ouvrez un article. Dans l’onglet Réseau du navigateur, cherchez la requête qui se termine par `/comments`. Elle est déjà partie, avant même que vous ayez écrit un mot.
>
> Au chargement de la page, ce lien demande le formulaire de commentaire.
>
> ```html
> hx-get={url!(/article/{slug}/comments)}
> hx-trigger="load"
> hx-select="#comment-form"
> ```
>
> HTMX cherche l’élément `#comment-form` dans le HTML reçu. Regardez maintenant où ce formulaire envoie votre texte.
>
> ```html
> method="post"
> action={url!(/article/{slug}/comments)}
> hx-swap="none"
> ```
>
> Même adresse, deuxième requête. Cette fois, le formulaire demande à HTMX de laisser la page telle quelle. Après l’enregistrement, le serveur répond `204 No Content`. Le nouveau commentaire arrive par un autre chemin. Auto Refresh détecte la modification et actualise la discussion, comme il le fait pour les autres lecteurs de l’article.
>
> C’est pour cette raison que vérifier l’adresse seule ne suffit pas. Si le GET renvoyait uniquement du JSON, HTMX n’aurait aucun formulaire HTML à extraire. RWF peut détecter cette incompatibilité à la compilation. En revanche, il faut encore vérifier que le HTML contient bien un élément nommé `comment-form`.

Cette explication réunit [le traitement du POST](../examples/journal/routes/article/%5Bslug%5D/comments/post.rt#L12-L16), [le déclenchement de la mise à jour](../examples/journal/routes/article/%5Bslug%5D/get.rt#L196-L218) et deux décisions de conception, [la méthode déduite de l’usage](adr/0005-infer-url-method.md) et [la vérification du type de réponse](adr/0006-check-html-representations.md). L’essai a été confronté au code. Il reste à l’essayer avec un lecteur devant Journal.

## Trois retours d’expérience utiles

- Chez Fern, [Devin Logan](https://buildwithfern.com/post/ai-assisted-technical-writer) a dû réintégrer un filtre facultatif parmi les réglages d’export PDF. L’IA en avait fait une étape à part. Pour l’installation de RWF, on peut faire le même contrôle en suivant uniquement les étapes indispensables, puis en vérifiant quand le lecteur doit modifier son `PATH`.
- Chez Apollo, le relecteur IA inventait des règles et demandait vaguement plus de clarté. [Daniel Abdelsamed](https://www.apollographql.com/blog/how-we-taught-an-ai-to-nitpick-docs) montre comment son équipe lui a donné, pour chaque règle, un exemple, un contre-exemple et une raison. Le couple de phrases sur la onzième ligne ferait un bon exemple pour RWF.
- [Tom Johnson](https://idratherbewriting.com/ai/prompt-engineering-code-samples.html) a soumis à des ingénieurs des exemples Java/gRPC préparés avec l’IA. Les deux exemples revenus de relecture avaient nécessité de nombreuses corrections du code et du texte. Dans RWF, on peut déjà contrôler chaque affirmation en pointant la ligne qui permet de la vérifier.

## Deux skills à essayer sur une page

1. [documentation-diataxis de Canonical](https://github.com/canonical/workshop/blob/main/.github/skills/documentation-diataxis/SKILL.md) analyse la fonction d’une page. Je l’utiliserais pour repérer les moments où un lecteur en train de suivre un [tutoriel](https://diataxis.fr/tutorials/) doit s’interrompre pour lire une longue [explication](https://diataxis.fr/explanation/). Une phrase qui éclaire le geste en cours peut rester sur place.
2. [doc-coauthoring d’Anthropic](https://github.com/anthropics/skills/blob/main/skills/doc-coauthoring/SKILL.md) propose notamment de tester le texte avec un agent sans contexte. Je lui donnerais seulement la page rendue. « D’où vient le nouveau commentaire ? Que se passe-t-il si le GET ne renvoie que du JSON ? Cite le passage qui justifie chaque réponse. » S’il complète grâce à ses connaissances de HTMX, on ne sait toujours pas si la page se suffit à elle-même.

Pour les installer dans Codex, les commandes suivantes récupèrent les versions disponibles sur les branches principales des deux dépôts.

```sh
installer="$HOME/.codex/skills/.system/skill-installer/scripts/install-skill-from-github.py"
python3 "$installer" --repo canonical/workshop --path .github/skills/documentation-diataxis
python3 "$installer" --repo anthropics/skills --path skills/doc-coauthoring
```

Je testerais d’abord l’original et l’essai HTMX auprès de quelqu’un qui découvre RWF. Le résultat intéressant est la première phrase où cette personne doit aller chercher ailleurs pour continuer. C’est là que la prochaine révision devrait commencer.

**Attention à la copie de relecture existante.** Des pages ont évolué depuis sa génération. Par exemple, [l’installation actuelle](../site/guide.json) utilise `rwf start`, tandis que les [variantes d’installation](../site/review/chapters/installation.json) parlent encore de compiler Rattle. Il faut rapprocher les choix de la version actuelle avant de réutiliser un export.
