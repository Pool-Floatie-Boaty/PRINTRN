# Private GitHub Setup

This project did not start as a git repo. If you want to publish it to a private GitHub repo without stamping your normal identity onto it, use a neutral repo-local git identity and a separate SSH host alias.

## Goal

Keep this repo isolated from your usual GitHub CLI identity and your usual personal name/email.

That means:

- local repo-specific neutral git name/email
- separate SSH key for this project or this alternate GitHub account
- separate SSH host alias so `git push` does not silently use your default GitHub key
- a repo owner that is not your normal public username if you do not want that visible anywhere

## 1. Initialize local git

From this folder:

```powershell
git init
git branch -M main
```

## 2. Set repo-local author identity

Use repo-local config so it does not change your normal global identity.

Do not use your normal personal name or normal personal email here.

Use a neutral archive identity instead. Example:

```powershell
git config user.name "PRINTRN Archive"
git config user.email "printrn-archive@users.noreply.github.com"
```

Check it:

```powershell
git config --get user.name
git config --get user.email
```

## 3. Create a separate SSH key

Example:

```powershell
ssh-keygen -t ed25519 -f $HOME\\.ssh\\id_ed25519_printrn_private -C "printrn-archive"
```

Do not reuse your normal GitHub key if you want this separated cleanly.

## 4. Add an SSH host alias

Add something like this to `~/.ssh/config`:

```sshconfig
Host github-printrn
  HostName github.com
  User git
  IdentityFile ~/.ssh/id_ed25519_printrn_private
  IdentitiesOnly yes
```

This is the key step. The alias is what prevents accidental pushes through your default GitHub identity.

## 5. Create the private repo in the browser

Create a new private repo under either:

- a separate throwaway/private GitHub account
- a neutral org account

Do not create it under your normal public username if the goal is to avoid putting that name on the project.

Example repo name:

- `printrn`
- `printrn-handoff`

Do not initialize it with a README if you want to push this folder directly.

## 6. Add the remote with the alias

Use the SSH alias, not plain `github.com`:

```powershell
git remote add origin git@github-printrn:OWNER/REPO.git
```

Verify:

```powershell
git remote -v
```

Expected shape:

```text
origin  git@github-printrn:OWNER/REPO.git (fetch)
origin  git@github-printrn:OWNER/REPO.git (push)
```

## 7. First push

```powershell
git add .
git commit -m "Initial handoff snapshot"
git push -u origin main
```

## What not to do

- do not use `git@github.com:OWNER/REPO.git` if you want identity separation
- do not rely on global `git config user.*`
- do not assume `gh auth` is using the account you want

## Identity notes

Git commits do not inherently expose your GitHub username. They expose the git author name and email you set locally.

What can still reveal identity:

- pushing to a repo owned by your normal public GitHub username
- using your normal personal name in `git config user.name`
- using your normal personal email in `git config user.email`

If you want a clean handoff/archive posture, use all three of these:

- neutral repo owner
- neutral git author name
- neutral email or GitHub noreply email tied to the separate account

## If you want to use HTTPS instead

You can use an HTTPS remote with a PAT from the alternate account, but SSH aliasing is cleaner and less likely to mix identities.

## Minimal publish checklist

- `git init`
- local `git config user.name`
- local `git config user.email`
- separate SSH key
- separate SSH host alias
- private repo created in the alternate account
- `origin` uses `git@github-printrn:...`
