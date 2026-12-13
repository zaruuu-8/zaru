#include <unistd.h>

int main(void) {
  /* Opens the installed app; falls back to the build next to this launcher (apps/desktop/release/final). */
  const char *installed = "/Applications/Zaru AI.app";
  const char *packaged = "apps/desktop/release/final/Zaru AI.app";
  const char *target = access(installed, F_OK) == 0 ? installed : packaged;

  execl("/usr/bin/open", "open", target, (char *)NULL);
  return 1;
}
