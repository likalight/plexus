# Plexus security and compliance

This folder is Plexus's security programme: what we protect, how, and where the evidence lives.
It is written against the SOC 2 Trust Services Criteria for **Security** (the common criteria, CC1–CC9).

> **Status:** Plexus is a student project with no operating company and **no SOC 2 report**.
> These documents are the groundwork an auditor would test. Do not claim SOC 2 compliance until
> a licensed CPA firm has issued a report.

| Document | What it covers |
| --- | --- |
| [Security overview](overview.md) | One page for customers: architecture, data, access, agents |
| [Control matrix](controls.md) | Each SOC 2 common criterion → Plexus control → evidence → status |
| [Policies](policies/) | The written rules an auditor reads first |
| [SECURITY.md](../../SECURITY.md) | How to report a vulnerability |

## Policies

| Policy | Owner | Review |
| --- | --- | --- |
| [Information security](policies/information-security.md) | Security owner | Yearly |
| [Access control](policies/access-control.md) | Security owner | Yearly; access reviewed quarterly |
| [Change management](policies/change-management.md) | Engineering owner | Yearly |
| [Data handling and encryption](policies/data-handling.md) | Security owner | Yearly |
| [Incident response](policies/incident-response.md) | Security owner | Yearly; tested yearly |
| [Vendor management](policies/vendor-management.md) | Security owner | Yearly; vendor reports checked yearly |
| [Business continuity and backups](policies/business-continuity.md) | Engineering owner | Yearly; restore tested yearly |
| [Acceptable use](policies/acceptable-use.md) | Security owner | Yearly; acknowledged at joining |

Until there is a team, one person holds every owner role. Record each review as a dated line in the
policy's **Review log** and commit it; the git history is the evidence.
