var express = require("express");
var router = express.Router();
let { checkLogin } = require('../utils/authHandler');
let { uploadImage } = require('../utils/upload');
let messageModel = require('../schemas/messages');

// GET /
// Lấy tin nhắn cuối cùng của mỗi cuộc trò chuyện mà user hiện tại tham gia
// (user hiện tại là người gửi HOẶC người nhận)
router.get("/", checkLogin, async function (req, res, next) {
    try {
        let currentUserId = req.user._id;

        // Dùng aggregation để lấy tin nhắn mới nhất cho mỗi "cặp" hội thoại
        let messages = await messageModel.aggregate([
            {
                $match: {
                    $or: [
                        { from: currentUserId },
                        { to: currentUserId }
                    ]
                }
            },
            { $sort: { createdAt: -1 } },
            {
                // Tạo trường conversationKey: ghép 2 ID theo thứ tự nhỏ→lớn để group đúng cặp
                $addFields: {
                    conversationKey: {
                        $cond: {
                            if: { $lt: [{ $toString: "$from" }, { $toString: "$to" }] },
                            then: { $concat: [{ $toString: "$from" }, "_", { $toString: "$to" }] },
                            else: { $concat: [{ $toString: "$to" }, "_", { $toString: "$from" }] }
                        }
                    }
                }
            },
            {
                $group: {
                    _id: "$conversationKey",
                    lastMessage: { $first: "$$ROOT" }
                }
            },
            { $replaceRoot: { newRoot: "$lastMessage" } },
            { $sort: { createdAt: -1 } }
        ]);

        // Populate thủ công sau aggregate
        let populated = await messageModel.populate(messages, [
            { path: "from", select: "username fullName avatarUrl" },
            { path: "to", select: "username fullName avatarUrl" }
        ]);

        res.send(populated);
    } catch (err) {
        res.status(500).send({ message: err.message });
    }
});

// GET /:userID
// Lấy toàn bộ tin nhắn giữa user hiện tại và userID
// (from: currentUser, to: userID) HOẶC (from: userID, to: currentUser)
router.get("/:userID", checkLogin, async function (req, res, next) {
    try {
        let currentUserId = req.user._id;
        let otherUserId = req.params.userID;

        let messages = await messageModel
            .find({
                $or: [
                    { from: currentUserId, to: otherUserId },
                    { from: otherUserId, to: currentUserId }
                ]
            })
            .populate("from", "username fullName avatarUrl")
            .populate("to", "username fullName avatarUrl")
            .sort({ createdAt: 1 });

        res.send(messages);
    } catch (err) {
        res.status(500).send({ message: err.message });
    }
});

// POST /
// Gửi tin nhắn đến userID
// Body: to (userID nhận), text (nếu là text)
// File: nếu có upload file thì type = "file", text = path file
router.post("/", checkLogin, uploadImage.single('file'), async function (req, res, next) {
    try {
        let currentUserId = req.user._id;
        let toUserId = req.body.to;

        if (!toUserId) {
            return res.status(400).send({ message: "Thiếu trường 'to' (userID người nhận)" });
        }

        let type, text;

        if (req.file) {
            // Có upload file
            type = "file";
            text = req.file.path;
        } else {
            // Không có file → gửi text
            if (!req.body.text) {
                return res.status(400).send({ message: "Thiếu nội dung tin nhắn (text hoặc file)" });
            }
            type = "text";
            text = req.body.text;
        }

        let newMessage = new messageModel({
            from: currentUserId,
            to: toUserId,
            messageContent: { type, text }
        });

        await newMessage.save();

        let saved = await messageModel
            .findById(newMessage._id)
            .populate("from", "username fullName avatarUrl")
            .populate("to", "username fullName avatarUrl");

        res.send(saved);
    } catch (err) {
        res.status(500).send({ message: err.message });
    }
});

module.exports = router;
