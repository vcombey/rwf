# Infer the HTTP method from the use of a URL

Keep `url!(/login)` independent of the method. The link, form or HTMX attribute already determines the request method, and repeating it in the URL expression would allow the two declarations to disagree. Check the operation and its parameters at the point of use, including when a component receives a destination from its caller.
