"""eventmem MCP adapter.

A thin MCP server in front of the local eventmem daemon.  It never imports the
eventmem core package, opens SQLite, or loads an embedding model.
"""

__version__ = "0.6.6"
