"""
Bridge Telegram pour échange de fichiers dans eCasa.
Réception et envoi de fichiers via les commandes Telegram.
"""

import os
import logging
from datetime import datetime
from typing import Optional

logger = logging.getLogger("ecasa.telegram")

# Dossier pour les fichiers échangés
UPLOAD_FOLDER = "uploads"
MEDIA_FOLDER = "media"

def setup_telegram_handlers(application):
    """Configure les handlers pour les fichiers dans l'application Telegram."""
    try:
        from telegram.ext import MessageHandler, CommandHandler, filters
        
        application.add_handler(MessageHandler(filters.Document.ALL | filters.PHOTO | filters.VIDEO, handle_file))
        application.add_handler(CommandHandler("sendfile", send_file_command))
        application.add_handler(CommandHandler("files", list_files_command))
        application.add_handler(CommandHandler("upload", upload_info_command))
        
        os.makedirs(UPLOAD_FOLDER, exist_ok=True)
        os.makedirs(MEDIA_FOLDER, exist_ok=True)
        
        logger.info("✅ Handlers Telegram fichiers configurés")
    except ImportError:
        logger.warning("Telegram non installé, handlers fichiers non chargés")

async def handle_file(update, context):
    """Reçoit un fichier depuis Telegram."""
    try:
        if update.message.document:
            doc = update.message.document
            filename = doc.file_name
            file_id = doc.file_id
            
            logger.info(f"📄 Fichier reçu: {filename} (ID: {file_id})")
            
            # Télécharger le fichier
            file = await context.bot.get_file(file_id)
            file_path = os.path.join(UPLOAD_FOLDER, filename)
            
            await file.download_to_drive(file_path)
            await update.message.reply_text(f"✅ Fichier reçu: {filename}\n📁 Emplacement: {file_path}")
            
        elif update.message.photo:
            photo = update.message.photo[-1]
            file_id = photo.file_id
            timestamp = datetime.now().strftime("%Y%m%d_%H%M%S")
            filename = f"photo_{timestamp}.jpg"
            
            logger.info(f"📷 Photo reçue: {filename}")
            
            file = await context.bot.get_file(file_id)
            file_path = os.path.join(UPLOAD_FOLDER, filename)
            
            await file.download_to_drive(file_path)
            await update.message.reply_text(f"✅ Photo sauvegardée: {filename}")
            
    except Exception as e:
        logger.error(f"❌ Erreur réception fichier: {e}")
        await update.message.reply_text(f"❌ Erreur: {str(e)}")

async def send_file_command(update, context):
    """Envoie un fichier stocké."""
    if not context.args:
        await update.message.reply_text("ℹ️ Usage: /sendfile nom_du_fichier.ext\n📁 Fichiers disponibles:\n" + "\n".join(get_available_files()))
        return
    
    filename = context.args[0]
    file_path = os.path.join(UPLOAD_FOLDER, filename)
    
    if os.path.exists(file_path):
        with open(file_path, 'rb') as f:
            await update.message.reply_document(document=f)
        logger.info(f"📤 Fichier envoyé: {filename}")
    else:
        await update.message.reply_text(f"❌ Fichier non trouvé: {filename}\n📂 Fichiers disponibles:\n" + "\n".join(get_available_files()))

async def list_files_command(update, context):
    """Liste les fichiers disponibles."""
    files = get_available_files()
    if files:
        await update.message.reply_text("📁 Fichiers disponibles:\n" + "\n".join(files))
    else:
        await update.message.reply_text("📂 Aucun fichier stocké.")

async def upload_info_command(update, context):
    """Info sur la zone d'upload."""
    await update.message.reply_text(f"📁 Répertoire d'upload: {UPLOAD_FOLDER}/\n📤 Envoyez un fichier pour le sauvegarder.\n📥 Utilisez /sendfile nom_fichier pour le recevoir.")

def get_available_files():
    """Retourne la liste des fichiers disponibles."""
    try:
        os.makedirs(UPLOAD_FOLDER, exist_ok=True)
        return os.listdir(UPLOAD_FOLDER)
    except:
        return []