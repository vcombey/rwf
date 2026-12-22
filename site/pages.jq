# Keep both languages on the same set of routes and section anchors.
def tr: if $locale=="fr" then .[1] else .[0] end;
def translate: gsub("\\{\\{(?<english>[^{}|]+)\\|(?<french>[^{}|]+)\\}\\}"; if $locale=="fr" then .french else .english end);
def numbered($i;$title): (($i+1)|tostring)+". "+$title;
def stages:
  [$groups|to_entries[] | .key as $i | .value |
    {id:.id, name:numbered($i;(.name|tr)), pages:.pages}];
def link: "<a href=\"@lang/chapitres/"+.slug+"/\">"+(.title|tr|@html)+"</a>";
def library:
  [stages[] | "<div class=\"nav-group\"><h3>"+.name+"</h3><ul>"+
    ([.pages[] | "<li>"+link+"</li>"]|join(""))+"</ul></div>"]|join("");
def outline($title;$items):
  "<aside class=\"outline\"><nav aria-label=\""+$title+"\"><h2>"+$title+"</h2><ul>"+
    ([$items[]|"<li><a href=\"#"+.id+"\">"+.name+"</a></li>"]|join(""))+"</ul></nav></aside>";
def guide:
  "<main id=\"contenu\"><h1>{{RWF Guide|Guide RWF}}</h1>"+
  "<p class=\"lede\">{{RWF is a full-stack web framework for Rattle. Follow the learning path below to build your first app, then jump into any feature guide for design details and reference.|RWF est un framework web full-stack pour Rattle. Suivez le parcours ci-dessous pour créer votre première application, puis consultez les guides thématiques pour les choix de conception et la documentation de référence.}}</p>"+
  "<div class=\"guide-actions\">"+($groups[0].pages[0]|link|sub("<a ";"<a class=\"start\" "))+
    ($groups[0].pages[1]|link|sub("<a ";"<a class=\"start-secondary\" "))+"</div>"+
  "<div class=\"stages\">"+([stages[]|"<section class=\"stage\" id=\""+.id+"\"><h2>"+.name+"</h2><ul>"+
    ([.pages[]|"<li>"+link+"<p>"+(.intro|tr)+"</p></li>"]|join(""))+"</ul></section>"]|join(""))+"</div></main>"+
  outline("{{Learning Path|Parcours}}";stages);
def example:
  (if .file then ($files[0][.file] // error(.file)) as $source |
    (.file|ltrimstr("examples/journal/")) as $path |
    (if $path != .file then "@lang/code/#"+$path+(if .lines then ":"+(.lines[0]|tostring) else "" end)
     else $repo+"/"+.file+(if .lines then "#L"+(.lines[0]|tostring) else "" end) end) as $url |
    "<a hx-boost=\"false\" href=\""+$url+"\">"+$path+" ↗</a>"+
    "<pre><code data-language=\""+(.file|split(".")|last)+"\">"+
    ((if .lines then .lines as $span | $source|split("\n")|.[$span[0]-1:$span[1]]|join("\n") else $source end)|@html)
  else "<pre><code>"+(.sample|@html) end)+"</code></pre>";
def pager($slug):
  [$groups[].pages[]] as $pages | ($pages|map(.slug)|index($slug)) as $i |
  "<nav class=\"pager\" aria-label=\"{{Chapter navigation|Navigation entre chapitres}}\"><div>"+
    (if $i>0 then "<small>{{Previous|Précédent}}</small>"+($pages[$i-1]|link) else "" end)+
    "</div><div>"+(if $i+1<($pages|length) then "<small>{{Next|Suivant}}</small>"+($pages[$i+1]|link) else "" end)+
  "</div></nav>";
def chapter($page):
  ([$page+{id:"example",title:$page.section},$page.steps[]?] | to_entries |
    map(.key as $i|.value|.name=numbered($i;(.title|tr)))) as $parts |
  "<main id=\"contenu\"><a class=\"context\" href=\"@lang/guide/\">{{RWF Guide|Guide RWF}}</a>"+
  "<h1>"+($page.title|tr)+"</h1><p class=\"lede\">"+($page.intro|tr)+"</p>"+
  ([$parts[]|"<section id=\""+.id+"\"><h2>"+.name+"</h2>"+example+"<p>"+(.detail|tr)+"</p></section>"]|join(""))+
  "<section id=\"troubleshooting\"><h2>{{Troubleshooting|Dépannage}}</h2><ul>"+([$page.tips[]|"<li>"+tr+"</li>"]|join(""))+"</ul></section>"+
  pager($page.slug)+"</main>"+outline("{{On this page|Sur cette page}}";$parts+[{id:"troubleshooting",name:"{{Troubleshooting|Dépannage}}"}]);
# Keep the highlighted projection in the landing demo identical to the checked action.
def article_query:
  ($files[0]["examples/journal/routes/article/[slug]/get.rt"] |
    (capture("(?<query>pub async fn action[\\s\\S]*?\"#\\)\\.await\\?;)").query // error("Missing article query"))) as $src |
    ($src | @html |
      gsub("(?<word>\\b(?:pub async fn|await|let|sql!|as|SELECT|FROM|WHERE|AND|JOIN|ON|AS|EXISTS|LIMIT)\\b)";"<span class=\"code-key\">"+.word+"</span>") |
      sub("ArticleSlug";"<span class=\"contract-token contract-input\" data-type=\"request\" data-link=\"address\">ArticleSlug</span>") |
      sub("\\{slug\\}";"<span class=\"contract-token\" data-type=\"request\" data-link-source=\"address\">{slug}</span>") |
      gsub("\\{ctx[.]user\\}";"<span class=\"code-param\">{ctx.user}</span>") |
      gsub("&quot;(?<key>article\\.(?:slug|title|description|body|author\\.username|author\\.following))&quot;";"<span class=\"contract-token\" data-type=\"response\" data-link=\""+.key+"\">&quot;"+.key+"&quot;</span>")) +
    "\n    <span class=\"code-comment\">// …</span>\n}";
def chapter_results:
  [$groups[].pages[] |
    ([.slug, (.title|tr), (.intro|tr), (.section|tr), (.detail|tr), (.tips[]|tr),
      (.steps[]? | (.title|tr), (.detail|tr))] | join(" ") | gsub("<[^>]+>";" ") | @html) as $terms |
    "<li data-search-text=\""+$terms+"\"><a href=\"@lang/chapitres/"+.slug+"/\">"+
      (.title|tr|@html)+"</a><p>"+(.intro|tr|@html)+"</p></li>"] | join("\n");
def search:
  "<main id=\"contenu\"><section data-static-search><h1>{{Search|Recherche}}</h1><ul class=\"results\">"+
  chapter_results+"</ul><p data-search-empty hidden>{{No chapters found.|Aucun chapitre trouvé.}}</p></section></main><aside class=\"outline\"></aside>";
def render($path;$title;$body):
  (if $locale=="fr" then "/fr" else "" end) as $prefix |
  (if $locale=="fr" then "" else "/fr" end) as $other |
  (if $path=="" or $path=="code/" then $body else $shell|sub("@library";library)|sub("@body";$body) end |
    translate|gsub("@title";$title)|gsub("@locale";$locale)|
    gsub("@other";$base+$other+"/"+$path)|gsub("@lang";$base+$prefix)|gsub("@root";$base)) as $result |
  {path:($prefix+"/"+$path+"index.html"), body:$result};

render("";"RWF — The Singularity Framework";($landing|sub("@article-query";article_query)|sub("@chapters";chapter_results)|sub("@count";([$groups[].pages[]]|length|tostring)))),
render("guide/";"Guide · RWF";guide),
render("recherche/";"RWF · "+(["Search","Recherche"]|tr);search),
render("code/";"Code · RWF";$explorer),
( $groups[].pages[]| . as $page | render("chapitres/"+.slug+"/";(.title|tr)+" · RWF";chapter($page)))
