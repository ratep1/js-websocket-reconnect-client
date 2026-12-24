export default {
	extends: ["@commitlint/config-conventional"],
	// Dependabot and generated bodies contain long links.
	rules: { "body-max-line-length": [0], "footer-max-line-length": [0] },
};
